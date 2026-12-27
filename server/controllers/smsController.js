// server/controllers/smsController.js
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  SMS CONTROLLER  (Per-Tenant)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//
//  All handlers use req.tenantDb (set by tenantMiddleware) for protected routes.
//  The Twilio SMS webhook resolves tenantId from ?tenantId= query param.
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

'use strict';

const Twilio = require('twilio');
const { getTenantDb } = require('../db/connectionManager');
const { getModels }   = require('../models/tenantModels');
const { getTwilioSettings } = require('../utils/twilioService');
const { sendPlivoSms } = require('../utils/plivoService');
const { decryptField } = require('../utils/encryptionUtil');
const { extractLookupVariants, formatForDialing } = require('../utils/phoneNumberUtil');
const agentSimService = require('../Services/agentSimulatorService');

const OPT_OUT_KEYWORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT']);

// ─── getInbox ──────────────────────────────────────────────────────────────────
// @route   GET /api/sms/inbox
// @access  Private (per-tenant)
// Returns paginated SMS messages + ALL SMS-capable numbers (Twilio + BulkVS active)
exports.getInbox = async (req, res) => {
  try {
    const { SmsMessage, TwilioNumber, BulkvsNumber, PlivoNumber } = getModels(req.tenantDb);

    const page   = Math.max(1, parseInt(req.query.page  || '1', 10));
    const limit  = Math.min(100, parseInt(req.query.limit || '50', 10));
    const skip   = (page - 1) * limit;
    const number = req.query.number || null;
    const search = req.query.search || null;

    // Build filter (note: SmsMessage.body is AES-256-GCM encrypted at rest, so text search filters decrypted results cleanly)
    const filter = {};
    if (number) filter.$or = [{ to: number }, { from: number }];

    const searchLower = search ? String(search).trim().toLowerCase() : '';
    const digitsOnly = search ? String(search).replace(/\D/g, '') : '';

    const [rawMessages, twilioNumbers, bulkvsNumbers, plivoNumbers] = await Promise.all([
      SmsMessage.find(filter).sort({ createdAt: -1 }).limit(searchLower ? 500 : skip + limit).lean(),
      TwilioNumber.find({ 'capabilities.sms': true }, 'phoneNumber friendlyName').lean(),
      BulkvsNumber.find({ status: 'active' }, 'phoneNumber label friendlyName').lean(),
      PlivoNumber.find({ status: 'active', smsEnabled: { $ne: false } }, 'phoneNumber friendlyName').lean(),
    ]);

    const { decryptField } = require('../utils/encryptionUtil');
    let decryptedMessages = rawMessages.map(m => ({ ...m, body: decryptField(m.body) }));
    if (searchLower) {
      decryptedMessages = decryptedMessages.filter(m =>
        (digitsOnly && (String(m.from || '').includes(digitsOnly) || String(m.to || '').includes(digitsOnly))) ||
        String(m.from || '').toLowerCase().includes(searchLower) ||
        String(m.to || '').toLowerCase().includes(searchLower) ||
        String(m.body || '').toLowerCase().includes(searchLower)
      );
    }
    const total = searchLower ? decryptedMessages.length : await SmsMessage.countDocuments(filter);
    const messages = decryptedMessages.slice(skip, skip + limit);

    // Unread counts per number (inbound only)
    const unreadCounts = await SmsMessage.aggregate([
      { $match: { isRead: false, direction: 'inbound' } },
      { $group: { _id: '$to', count: { $sum: 1 } } },
    ]);
    const unreadMap = {};
    unreadCounts.forEach(r => { unreadMap[r._id] = r.count; });

    // Combine Twilio + BulkVS + Plivo numbers, tag the source
    const allNumbers = [
      ...twilioNumbers.map(n => ({
        phoneNumber:  n.phoneNumber,
        friendlyName: n.friendlyName || n.phoneNumber,
        source:       'twilio',
        unread:       unreadMap[n.phoneNumber] || 0,
      })),
      ...bulkvsNumbers.map(n => ({
        phoneNumber:  n.phoneNumber,
        friendlyName: n.label || n.friendlyName || `BulkVS ${n.phoneNumber}`,
        source:       'bulkvs',
        unread:       unreadMap[n.phoneNumber] || 0,
      })),
      ...plivoNumbers.map(n => ({
        phoneNumber:  n.phoneNumber,
        friendlyName: n.friendlyName || `Plivo ${n.phoneNumber}`,
        source:       'plivo',
        unread:       unreadMap[n.phoneNumber] || 0,
      })),
    ];

    res.status(200).json({
      messages,
      total,
      page,
      totalPages: Math.ceil(total / limit),
      numbers: allNumbers,
    });
  } catch (error) {
    console.error('[SMS] getInbox error:', error.message);
    res.status(500).json({ message: 'Server error fetching SMS inbox.', error: error.message });
  }
};

// ─── sendReply ─────────────────────────────────────────────────────────────────
// @route   POST /api/sms/reply
// @access  Private (per-tenant)
// Body: { to, from, body }  — 'from' can be a Twilio OR BulkVS number owned by this tenant
exports.sendReply = async (req, res) => {
  const { to, from, body } = req.body;

  if (!to || !from || !body) {
    return res.status(400).json({ message: 'to, from, and body are required.' });
  }

  try {
    const { SmsMessage, TwilioNumber, BulkvsNumber, PlivoNumber, DNCContact } = getModels(req.tenantDb);

    const normalizedTo = formatForDialing(to, 'auto', null) || String(to).trim();

    // Enforce DNC list before sending outbound SMS
    const dncMatch = await DNCContact.findOne({ phone: { $in: extractLookupVariants(normalizedTo) } }).lean();
    if (dncMatch) {
      return res.status(403).json({ message: `Recipient ${normalizedTo} is on the Do Not Contact (DNC) list.` });
    }

    // Validate that 'from' belongs to this tenant (Twilio OR BulkVS OR Plivo)
    const [ownedTwilio, ownedBulkvs, ownedPlivo] = await Promise.all([
      TwilioNumber.findOne({ phoneNumber: from }).lean(),
      BulkvsNumber.findOne({ phoneNumber: from, status: 'active' }).lean(),
      PlivoNumber.findOne({ phoneNumber: from, status: 'active' }).lean(),
    ]);

    if (!ownedTwilio && !ownedBulkvs && !ownedPlivo) {
      return res.status(400).json({ message: `Number ${from} is not in your account or is inactive.` });
    }

    let sent;
    if (ownedPlivo) {
      sent = await sendPlivoSms(req.tenantDb, { from, to: normalizedTo, body });
    } else {
      const settings = await getTwilioSettings(req.tenantDb);
      if (!settings.accountSID || !settings.authToken) {
        return res.status(400).json({ message: 'Twilio credentials not configured in your settings.' });
      }

      const twilioClient = new Twilio(settings.accountSID, settings.authToken);

      // Build message options — use BYOC trunk for BulkVS numbers
      const msgOptions = { to: normalizedTo, from, body };
      if (ownedBulkvs && settings.byocTrunkSid) {
        msgOptions.byocTrunkSid = settings.byocTrunkSid;
      }

      sent = await twilioClient.messages.create(msgOptions);
    }

    // Store outbound message in this tenant's DB (encrypted at rest by SmsMessage hooks)
    const saved = await SmsMessage.create({
      messageSid: sent.sid,
      from,
      to: normalizedTo,
      body,
      direction:  'outbound',
      status:     sent.status,
      isRead:     true,
    });

    res.status(200).json({ message: 'SMS sent successfully.', sms: saved });
  } catch (error) {
    console.error('[SMS] sendReply error:', error.message);
    res.status(500).json({ message: 'Failed to send SMS.', error: error.message });
  }
};

// ─── markRead ──────────────────────────────────────────────────────────────────
// @route   PATCH /api/sms/:id/read
// @access  Private (per-tenant)
exports.markRead = async (req, res) => {
  try {
    const { SmsMessage } = getModels(req.tenantDb);
    await SmsMessage.findByIdAndUpdate(req.params.id, { isRead: true });
    res.status(200).json({ message: 'Marked as read.' });
  } catch (error) {
    console.error('[SMS] markRead error:', error.message);
    res.status(500).json({ message: 'Failed to mark as read.', error: error.message });
  }
};

// ─── markThreadRead ───────────────────────────────────────────────────────────
// @route   PATCH /api/sms/thread-read
// @access  Private (per-tenant)
// Body: { number } — mark all inbound messages TO this number as read
exports.markThreadRead = async (req, res) => {
  const { number } = req.body;
  if (!number) return res.status(400).json({ message: 'number is required.' });

  try {
    const { SmsMessage } = getModels(req.tenantDb);
    await SmsMessage.updateMany({ to: number, isRead: false }, { $set: { isRead: true } });
    res.status(200).json({ message: 'Thread marked as read.' });
  } catch (error) {
    console.error('[SMS] markThreadRead error:', error.message);
    res.status(500).json({ message: 'Failed to mark thread as read.', error: error.message });
  }
};

// ─── receiveSmsWebhook ────────────────────────────────────────────────────────
// @route   POST /api/sms/webhook?tenantId=<adminId>
// @access  Public (Twilio posts here)
// Twilio posts: MessageSid, From, To, Body, NumSegments, SmsStatus
// Plivo posts:  MessageUUID, From, To, Text, Units, Type
exports.receiveSmsWebhook = async (req, res) => {
  const MessageSid = req.body.MessageSid || req.body.MessageUUID || `sms_${Date.now()}`;
  const From = req.body.From || '';
  const To = req.body.To || '';
  const Body = req.body.Body !== undefined ? req.body.Body : (req.body.Text || '');
  const NumSegments = req.body.NumSegments || req.body.Units || '1';
  const SmsStatus = req.body.SmsStatus || 'received';
  const tenantId = req.query.tenantId;

  // Always respond with empty XML so Twilio/Plivo knows we received it
  const respond = () => {
    res.type('text/xml');
    res.send('<Response></Response>');
  };

  if (!tenantId) {
    console.warn('[SMS Webhook] No tenantId in query — cannot store message.');
    return respond();
  }

  try {
    const tenantDb   = getTenantDb(tenantId);
    const { SmsMessage, Setting, TwilioNumber, BulkvsNumber, PlivoNumber, DNCContact } = getModels(tenantDb);

    // Upsert to avoid duplicates if Twilio retries
    await SmsMessage.updateOne(
      { messageSid: MessageSid },
      {
        $setOnInsert: {
          messageSid:  MessageSid,
          from:        From,
          to:          To,
          body:        Body || '',
          direction:   'inbound',
          status:      SmsStatus || 'received',
          isRead:      false,
          numSegments: parseInt(NumSegments || '1', 10),
        },
      },
      { upsert: true }
    );

    console.log(`[SMS Webhook] Tenant=${tenantId} | From=${From} → To=${To} | SID=${MessageSid}`);

    const upperBody = String(Body || '').trim().toUpperCase();
    if (OPT_OUT_KEYWORDS.has(upperBody) && From) {
      await DNCContact.updateOne(
        { phone: From },
        { $setOnInsert: { phone: From, reason: `SMS Opt-Out (${upperBody})`, source: 'auto' } },
        { upsert: true }
      ).catch(() => {});
    }

    // Check if tenant enabled AI Auto-Reply for inbound SMS
    const tenantSetting = await Setting.findOne({}).lean();
    const simCfg = tenantSetting?.agentSimulator;
    if (simCfg?.isEnabled && simCfg?.smsAutoReplyEnabled && simCfg?.smsAgentId && From && To) {
      try {
        const recentRaw = await SmsMessage.find({
          $or: [
            { from: From, to: To },
            { from: To, to: From },
          ],
        }).sort({ createdAt: -1 }).limit(6).lean();

        const threadHistory = recentRaw.reverse().map(m => ({
          direction: m.direction,
          body: decryptField(m.body),
        }));

        const aiResult = await agentSimService.requestAiSmsReply({
          tenantDb,
          from: From,
          to: To,
          body: Body || '',
          agentId: simCfg.smsAgentId,
          threadHistory,
        });

        if (aiResult?.reply) {
          const [ownedBulkvs, ownedTwilio, ownedPlivo] = await Promise.all([
            BulkvsNumber.findOne({ phoneNumber: To, status: 'active' }).lean(),
            TwilioNumber.findOne({ phoneNumber: To }).lean(),
            PlivoNumber.findOne({ phoneNumber: To, status: 'active' }).lean(),
          ]);
          if (ownedPlivo) {
            const sent = await sendPlivoSms(tenantDb, { from: To, to: From, body: aiResult.reply });
            await SmsMessage.create({
              messageSid: sent.sid,
              from: To,
              to: From,
              body: aiResult.reply,
              direction: 'outbound',
              status: sent.status || 'sent',
              isRead: true,
              aiGenerated: true,
            });
            console.log(`[SMS AI Auto-Reply][Plivo] Tenant=${tenantId} sent AI reply to ${From} (intent=${aiResult.intent})`);
          } else if (ownedBulkvs || ownedTwilio) {
            const settings = await getTwilioSettings(tenantDb);
            if (settings?.accountSID && settings?.authToken) {
              const client = new Twilio(settings.accountSID, settings.authToken);
              const msgOpts = { to: From, from: To, body: aiResult.reply };
              if (ownedBulkvs && settings.byocTrunkSid) msgOpts.byocTrunkSid = settings.byocTrunkSid;
              const sent = await client.messages.create(msgOpts);

              await SmsMessage.create({
                messageSid: sent.sid,
                from: To,
                to: From,
                body: aiResult.reply,
                direction: 'outbound',
                status: sent.status || 'sent',
                isRead: true,
                aiGenerated: true,
              });
              console.log(`[SMS AI Auto-Reply] Tenant=${tenantId} sent AI reply to ${From} (intent=${aiResult.intent})`);
            }
          }
        }
      } catch (aiErr) {
        console.warn('[SMS Webhook] AI auto-reply warning:', aiErr.message);
      }
    }
  } catch (error) {
    console.error('[SMS Webhook] Error storing message:', error.message);
    // Do NOT return 5xx — Twilio would retry. Always 200.
  }

  respond();
};

// ─── suggestAiReply ───────────────────────────────────────────────────────────
// @route   POST /api/sms/ai-suggest
// @access  Private (per-tenant)
exports.suggestAiReply = async (req, res) => {
  const { contactNumber, ourNumber, agentId } = req.body || {};
  if (!contactNumber || !ourNumber) {
    return res.status(400).json({ message: 'contactNumber and ourNumber are required.' });
  }

  try {
    const { SmsMessage, Setting } = getModels(req.tenantDb);
    const setting = await Setting.findOne({}).lean();
    const resolvedAgentId = agentId || setting?.agentSimulator?.smsAgentId || '';

    const rawThread = await SmsMessage.find({
      $or: [
        { from: contactNumber, to: ourNumber },
        { from: ourNumber, to: contactNumber },
      ],
    }).sort({ createdAt: -1 }).limit(10).lean();

    const ordered = rawThread.reverse().map(m => ({
      direction: m.direction,
      body: decryptField(m.body),
    }));
    const lastInbound = [...ordered].reverse().find(m => m.direction === 'inbound')?.body || ordered[ordered.length - 1]?.body || 'Customer inquiry';

    const result = await agentSimService.requestAiSmsReply({
      tenantDb: req.tenantDb,
      from: contactNumber,
      to: ourNumber,
      body: lastInbound,
      agentId: resolvedAgentId,
      threadHistory: ordered,
    });

    res.status(200).json({
      reply: result?.reply || '',
      intent: result?.intent || 'reply',
      appointmentBooked: result?.appointmentBooked || null,
    });
  } catch (error) {
    console.error('[SMS] suggestAiReply error:', error.message);
    res.status(500).json({ message: error.message || 'Failed to generate AI suggestion.' });
  }
};

// ─── getAiSmsConfig / saveAiSmsConfig ─────────────────────────────────────────
exports.getAiSmsConfig = async (req, res) => {
  try {
    const { Setting } = getModels(req.tenantDb);
    const s = await Setting.findOne({}).lean();
    res.status(200).json({
      agentSimEnabled: Boolean(s?.agentSimulator?.isEnabled),
      smsAutoReplyEnabled: Boolean(s?.agentSimulator?.smsAutoReplyEnabled),
      smsAgentId: s?.agentSimulator?.smsAgentId || '',
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.saveAiSmsConfig = async (req, res) => {
  try {
    const { smsAutoReplyEnabled, smsAgentId } = req.body || {};
    const { Setting } = getModels(req.tenantDb);
    const updated = await Setting.findOneAndUpdate(
      {},
      {
        $set: {
          ...(smsAutoReplyEnabled !== undefined ? { 'agentSimulator.smsAutoReplyEnabled': Boolean(smsAutoReplyEnabled) } : {}),
          ...(smsAgentId !== undefined ? { 'agentSimulator.smsAgentId': String(smsAgentId || '').trim() } : {}),
        },
      },
      { new: true, upsert: true }
    );
    res.status(200).json({
      message: 'SMS AI settings updated.',
      smsAutoReplyEnabled: Boolean(updated?.agentSimulator?.smsAutoReplyEnabled),
      smsAgentId: updated?.agentSimulator?.smsAgentId || '',
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
