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

// ─── getInbox ──────────────────────────────────────────────────────────────────
// @route   GET /api/sms/inbox
// @access  Private (per-tenant)
// Returns paginated SMS messages + ALL SMS-capable numbers (Twilio + BulkVS active)
exports.getInbox = async (req, res) => {
  try {
    const { SmsMessage, TwilioNumber, BulkvsNumber } = getModels(req.tenantDb);

    const page   = Math.max(1, parseInt(req.query.page  || '1', 10));
    const limit  = Math.min(100, parseInt(req.query.limit || '50', 10));
    const skip   = (page - 1) * limit;
    const number = req.query.number || null;
    const search = req.query.search || null;

    // Build filter
    const filter = {};
    if (number) filter.$or = [{ to: number }, { from: number }];
    if (search) {
      filter.$or = [
        { from: new RegExp(search.replace(/\D/g, ''), 'i') },
        { to:   new RegExp(search.replace(/\D/g, ''), 'i') },
        { body: new RegExp(search, 'i') },
      ];
    }

    const [messages, total, twilioNumbers, bulkvsNumbers] = await Promise.all([
      SmsMessage.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      SmsMessage.countDocuments(filter),
      TwilioNumber.find({ 'capabilities.sms': true }, 'phoneNumber friendlyName').lean(),
      BulkvsNumber.find({ status: 'active' }, 'phoneNumber label friendlyName').lean(),
    ]);

    // Unread counts per number (inbound only)
    const unreadCounts = await SmsMessage.aggregate([
      { $match: { isRead: false, direction: 'inbound' } },
      { $group: { _id: '$to', count: { $sum: 1 } } },
    ]);
    const unreadMap = {};
    unreadCounts.forEach(r => { unreadMap[r._id] = r.count; });

    // Combine Twilio + BulkVS numbers, tag the source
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
    const { SmsMessage, TwilioNumber, BulkvsNumber } = getModels(req.tenantDb);

    // Validate that 'from' belongs to this tenant (Twilio OR BulkVS)
    const [ownedTwilio, ownedBulkvs] = await Promise.all([
      TwilioNumber.findOne({ phoneNumber: from }).lean(),
      BulkvsNumber.findOne({ phoneNumber: from, status: 'active' }).lean(),
    ]);

    if (!ownedTwilio && !ownedBulkvs) {
      return res.status(400).json({ message: `Number ${from} is not in your account or is inactive.` });
    }

    const settings = await getTwilioSettings(req.tenantDb);
    if (!settings.accountSID || !settings.authToken) {
      return res.status(400).json({ message: 'Twilio credentials not configured in your settings.' });
    }

    const twilioClient = new Twilio(settings.accountSID, settings.authToken);

    // Build message options — use BYOC trunk for BulkVS numbers
    const msgOptions = { to, from, body };
    if (ownedBulkvs && settings.byocTrunkSid) {
      msgOptions.byocTrunkSid = settings.byocTrunkSid;
    }

    const sent = await twilioClient.messages.create(msgOptions);

    // Store outbound message in this tenant's DB
    const saved = await SmsMessage.create({
      messageSid: sent.sid,
      from,
      to,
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
exports.receiveSmsWebhook = async (req, res) => {
  const { MessageSid, From, To, Body, NumSegments, SmsStatus } = req.body;
  const tenantId = req.query.tenantId;

  // Always respond with empty TwiML so Twilio knows we received it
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
    const { SmsMessage } = getModels(tenantDb);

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
  } catch (error) {
    console.error('[SMS Webhook] Error storing message:', error.message);
    // Do NOT return 5xx — Twilio would retry. Always 200.
  }

  respond();
};
