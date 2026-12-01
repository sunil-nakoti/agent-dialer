// server/controllers/twilioController.js
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  TWILIO CONTROLLER  (Multi-Tenant)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//
//  Protected management routes  → use req.tenantDb (set by tenantMiddleware)
//  Public Twilio webhook routes → use getTenantDb(req.query.tenantId)
//
//  Tenant embedding in webhook URLs:
//    When purchasing a number or configuring call forwarding, the controller
//    builds Twilio voice URLs that include ?tenantId=<adminId>. Twilio stores
//    these URLs and sends them back on every webhook call, so the public
//    webhook handlers can resolve the correct tenant DB without a JWT.
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

'use strict';

const Twilio = require('twilio');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const moment = require('moment-timezone');

const { getTenantDb } = require('../db/connectionManager');
const { getModels } = require('../models/tenantModels');

// ─── Multer (voicemail audio upload) ─────────────────────────────────────────
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, '../uploads/voicemails');
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}-${file.originalname}`);
  },
});
const fileFilter = (req, file, cb) => {
  if (file.mimetype === 'audio/mpeg' || file.mimetype === 'audio/wav') cb(null, true);
  else cb(new Error('Only MP3 or WAV files are allowed'), false);
};
const upload = multer({ storage, fileFilter, limits: { fileSize: 5 * 1024 * 1024 } });

// ─── getTwilioClient ──────────────────────────────────────────────────────────
// Fetches Twilio credentials from the TENANT DB (each admin has their own)
const getTwilioClient = async (tenantDb) => {
  const { Setting } = getModels(tenantDb);
  const settings = await Setting.findOne({});
  if (!settings || !settings.accountSID || !settings.authToken) {
    throw new Error('Twilio API credentials not configured in your settings.');
  }
  return new Twilio(settings.accountSID, settings.authToken);
};

// ─── seedSettingsFromEnv ──────────────────────────────────────────────────────
// @route   POST /api/twilio/seed-settings
// @access  Private
const seedSettingsFromEnv = async (req, res) => {
  try {
    const { Setting } = getModels(req.tenantDb);
    const existing = await Setting.findOne({});
    if (existing) return res.status(200).json({ message: 'Settings already exist. No changes made.' });

    const sid = process.env.TWILIO_ACCOUNT_SID;
    const token = process.env.TWILIO_AUTH_TOKEN;
    if (!sid || !token) {
      return res.status(400).json({ message: 'TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN not set in environment.' });
    }

    await Setting.create({ accountSID: sid, authToken: token, provider: 'Twilio' });
    res.status(201).json({ message: 'Settings seeded from environment for this tenant.' });
  } catch (err) {
    console.error('[Twilio] seedSettingsFromEnv error:', err.message);
    res.status(500).json({ message: 'Failed to seed settings.', error: err.message });
  }
};

// ─── searchAvailableNumbers ───────────────────────────────────────────────────
// @route   GET /api/twilio/search
// @access  Private
const searchAvailableNumbers = async (req, res) => {
  const { areaCode, numberType } = req.query;
  if (!areaCode) return res.status(400).json({ message: 'Area code is required.' });
  if (!/^\d{3}$/.test(areaCode)) return res.status(400).json({ message: 'Invalid area code format.' });

  try {
    const twilioClient = await getTwilioClient(req.tenantDb);
    const searchOptions = { areaCode };
    let searchMethod = twilioClient.availablePhoneNumbers('US').local;

    if (numberType === 'tollFree') searchMethod = twilioClient.availablePhoneNumbers('US').tollFree;
    else if (numberType === 'mobile') { searchOptions.mmsEnabled = true; searchMethod = twilioClient.availablePhoneNumbers('US').mobile; }
    else { searchOptions.voiceEnabled = true; searchOptions.smsEnabled = true; }

    const availableNumbers = await searchMethod.list(searchOptions);
    res.status(200).json({
      message: `${availableNumbers.length} available numbers found.`,
      numbers: availableNumbers.map(n => ({
        phoneNumber: n.phoneNumber, friendlyName: n.friendlyName,
        capabilities: n.capabilities, isoCountry: n.isoCountry,
        locality: n.locality, region: n.region, postalCode: n.postalCode, rateCenter: n.rateCenter,
      })),
    });
  } catch (error) {
    console.error('[Twilio] searchAvailableNumbers error:', error.message);
    res.status(500).json({ message: 'Server error searching numbers.', error: error.message });
  }
};

// ─── purchaseNumbers ─────────────────────────────────────────────────────────
// @route   POST /api/twilio/buy
// @access  Private
//
// KEY: voiceUrl is built with ?tenantId= so getTwiml knows which tenant DB to use.
const purchaseNumbers = async (req, res) => {
  const { numbersToBuy, defaultAgentId } = req.body;
  if (!numbersToBuy || !Array.isArray(numbersToBuy) || numbersToBuy.length === 0) {
    return res.status(400).json({ message: 'No numbers provided for purchase.' });
  }

  try {
    const { TwilioNumber, Agent } = getModels(req.tenantDb);
    const tenantId = req.tenantId; // Set by tenantMiddleware

    let defaultAgent = null;
    if (defaultAgentId) {
      defaultAgent = await Agent.findById(defaultAgentId);
      if (!defaultAgent) return res.status(400).json({ message: 'Invalid default agent ID.' });
    }

    const twilioClient = await getTwilioClient(req.tenantDb);
    // [Hydrogen 4] Original: const baseUrl = process.env.PUBLIC_URL || 'https://byocdialer.nksny.com';
    const baseUrl = process.env.PUBLIC_URL || 'https://novadial.nksny.com';
    const purchasedResults = [];

    for (const numData of numbersToBuy) {
      try {
        if (!numData.phoneNumber) throw new Error('Invalid phone number provided.');

        const purchasedNumber = await twilioClient.incomingPhoneNumbers.create({
          phoneNumber: numData.phoneNumber,
          friendlyName: numData.friendlyName || `Purchased number ${numData.phoneNumber}`,
          voiceMethod: 'POST',
        });
        const twilioResponse = JSON.parse(JSON.stringify(purchasedNumber));

        const newTwilioNumber = await TwilioNumber.create({
          phoneNumber: purchasedNumber.phoneNumber,
          sid: purchasedNumber.sid,
          friendlyName: purchasedNumber.friendlyName,
          capabilities: purchasedNumber.capabilities,
          assignedTo: defaultAgentId || null,
          twilioResponse,
        });

        // ── Embed tenantId in voice URL and SMS webhook URL ────────────────
        const voiceUrl = `${baseUrl}/api/twilio/twiml/${newTwilioNumber._id}?tenantId=${encodeURIComponent(tenantId)}`;
        const smsUrl = `${baseUrl}/api/sms/webhook?tenantId=${encodeURIComponent(tenantId)}`;

        await twilioClient.incomingPhoneNumbers(purchasedNumber.sid).update({
          voiceUrl, voiceMethod: 'POST',
          smsUrl, smsMethod: 'POST',
        });
        await TwilioNumber.findByIdAndUpdate(newTwilioNumber._id, {
          twilioResponse: { ...twilioResponse, voiceUrl, smsUrl },
        });

        purchasedResults.push({
          status: 'success', phoneNumber: purchasedNumber.phoneNumber,
          dbId: newTwilioNumber._id, voiceUrlConfigured: voiceUrl,
          assignedTo: defaultAgent ? `${defaultAgent.firstName} ${defaultAgent.lastName}` : 'Unassigned',
        });
      } catch (error) {
        console.error(`[Twilio] Failed to purchase ${numData.phoneNumber}:`, error.message);
        purchasedResults.push({ status: 'failed', phoneNumber: numData.phoneNumber, error: error.message });
      }
    }

    const failedCount = purchasedResults.filter(r => r.status === 'failed').length;
    const successCount = purchasedResults.length - failedCount;
    res.status(successCount > 0 ? 200 : 400).json({
      message: `Purchased ${successCount} number(s), ${failedCount} failed.`,
      results: purchasedResults,
    });
  } catch (error) {
    console.error('[Twilio] purchaseNumbers error:', error.message);
    res.status(500).json({ message: 'Server error purchasing numbers.', error: error.message });
  }
};

// ─── getPurchasedNumbers ──────────────────────────────────────────────────────
// @route   GET /api/twilio/purchased
// @access  Private
const getPurchasedNumbers = async (req, res) => {
  try {
    const { TwilioNumber } = getModels(req.tenantDb);
    let numbers = await TwilioNumber.find()
      .populate('assignedTo', 'firstName lastName email')
      .sort({ purchasedAt: -1 });

    // Auto-sync if DB has no numbers yet but Twilio credentials are configured
    if (numbers.length === 0) {
      try {
        const client = await getTwilioClient(req.tenantDb);
        const incoming = await client.incomingPhoneNumbers.list({ limit: 1000 });
        if (incoming && incoming.length > 0) {
          const ops = incoming.map(num => ({
            updateOne: {
              filter: { sid: num.sid },
              update: {
                $set: {
                  phoneNumber: num.phoneNumber,
                  sid: num.sid,
                  friendlyName: num.friendlyName || '',
                  capabilities: num.capabilities,
                  status: num.status,
                }
              },
              upsert: true
            }
          }));
          await TwilioNumber.bulkWrite(ops, { ordered: false });
          numbers = await TwilioNumber.find()
            .populate('assignedTo', 'firstName lastName email')
            .sort({ purchasedAt: -1 });
        }
      } catch (syncErr) {
        // If not configured, fail quietly
      }
    }
    res.status(200).json({ message: 'Purchased numbers retrieved successfully.', numbers });
  } catch (error) {
    console.error('[Twilio] getPurchasedNumbers error:', error.message);
    res.status(500).json({ message: 'Server error fetching purchased numbers.', error: error.message });
  }
};

// ─── syncPurchasedNumbers ─────────────────────────────────────────────────────
// @route   POST /api/twilio/sync
// @access  Private
const syncPurchasedNumbers = async (req, res) => {
  try {
    const { TwilioNumber } = getModels(req.tenantDb);
    const client = await getTwilioClient(req.tenantDb);
    const incoming = await client.incomingPhoneNumbers.list({ limit: 1000 });

    const upserts = incoming.map(num =>
      TwilioNumber.updateOne(
        { sid: num.sid },
        {
          $set: {
            phoneNumber: num.phoneNumber, sid: num.sid,
            friendlyName: num.friendlyName, capabilities: num.capabilities,
            status: num.status, twilioResponse: JSON.parse(JSON.stringify(num)),
          }
        },
        { upsert: true }
      )
    );
    if (upserts.length) await Promise.all(upserts);

    const count = await TwilioNumber.countDocuments();
    res.status(200).json({ message: 'Sync complete', totalStored: count, synced: incoming.length });
  } catch (error) {
    console.error('[Twilio] syncPurchasedNumbers error:', error.message);
    res.status(500).json({ message: 'Failed to sync numbers from Twilio.', error: error.message });
  }
};

// ─── assignNumberToAgent ──────────────────────────────────────────────────────
// @route   PUT /api/twilio/:id/assign
// @access  Private
const assignNumberToAgent = async (req, res) => {
  const { id } = req.params;
  const { agentId } = req.body;
  if (!agentId) return res.status(400).json({ message: 'Agent ID is required.' });

  try {
    const { TwilioNumber, Agent } = getModels(req.tenantDb);
    const agent = await Agent.findById(agentId);
    if (!agent) return res.status(404).json({ message: 'Agent not found.' });

    const twilioNumber = await TwilioNumber.findByIdAndUpdate(
      id, { assignedTo: agentId }, { new: true, runValidators: true }
    ).populate('assignedTo', 'firstName lastName email');

    if (!twilioNumber) return res.status(404).json({ message: 'Twilio number not found.' });

    res.status(200).json({ message: 'Twilio number assigned successfully.', phoneNumber: twilioNumber });
  } catch (error) {
    console.error('[Twilio] assignNumberToAgent error:', error.message);
    res.status(500).json({ message: 'Server error assigning number.', error: error.message });
  }
};

// ─── configureCallForwarding ──────────────────────────────────────────────────
// @route   PUT /api/twilio/:id/forward
// @access  Private
//
// KEY: Rebuilds voiceUrl and fallback URLs with ?tenantId= embedded.
const configureCallForwarding = [
  upload.single('voicemailFile'),
  async (req, res) => {
    const { id } = req.params;
    const { forwardTo, enableRecording, timeout } = req.body;
    const tenantId = req.tenantId;

    try {
      const { TwilioNumber } = getModels(req.tenantDb);
      const twilioNumber = await TwilioNumber.findById(id);
      if (!twilioNumber) return res.status(404).json({ message: 'Twilio number not found.' });

      const twilioClient = await getTwilioClient(req.tenantDb);
      // [Hydrogen 4] Original: const baseUrl = process.env.PUBLIC_URL || 'https://byocdialer.nksny.com';
      const baseUrl = process.env.PUBLIC_URL || 'https://novadial.nksny.com';

      const updateData = {
        forwardTo: forwardTo || '',
        enableRecording: enableRecording === 'true' || enableRecording === true,
        timeout: Number(timeout) || 10,
      };
      if (req.file) {
        updateData.voicemailUrl = `/uploads/voicemails/${req.file.filename}`;
      }

      const updatedNumber = await TwilioNumber.findByIdAndUpdate(
        id, { $set: updateData }, { new: true, runValidators: true }
      ).populate('assignedTo', 'firstName lastName email');

      // ── Rebuild voiceUrl with tenantId ────────────────────────────────
      const voiceUrl = updateData.forwardTo
        ? `${baseUrl}/api/twilio/twiml/${id}?tenantId=${encodeURIComponent(tenantId)}`
        : '';

      await twilioClient.incomingPhoneNumbers(twilioNumber.sid).update({
        voiceUrl: voiceUrl || undefined,
        voiceMethod: 'GET',
      });

      res.status(200).json({ message: 'Call forwarding configured successfully.', phoneNumber: updatedNumber });
    } catch (error) {
      console.error('[Twilio] configureCallForwarding error:', error.message);
      if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      res.status(500).json({ message: 'Server error configuring call forwarding.', error: error.message });
    }
  },
];

// ─── getTwiml ─────────────────────────────────────────────────────────────────
// @route   POST /api/twilio/twiml/:id  (GET also supported)
// @access  Public (Twilio webhook)
const getTwiml = async (req, res) => {
  try {
    const { id } = req.params;
    const tenantId = req.query.tenantId;
    const { From } = req.body;

    if (!tenantId) {
      const twiml = new Twilio.twiml.VoiceResponse();
      twiml.say('This number is not configured correctly. No tenant context. Goodbye.');
      twiml.hangup();
      res.type('text/xml');
      return res.status(400).send(twiml.toString());
    }

    const tenantDb = getTenantDb(tenantId);
    const { TwilioNumber } = getModels(tenantDb);
    const twilioNumber = await TwilioNumber.findById(id);

    const twiml = new Twilio.twiml.VoiceResponse();
    // [Hydrogen 4] Original: const baseUrl = process.env.PUBLIC_URL || 'https://byocdialer.nksny.com';
    const baseUrl = process.env.PUBLIC_URL || 'https://novadial.nksny.com';

    if (!twilioNumber) {
      twiml.say('This number is not configured correctly. Goodbye.');
      twiml.hangup();
      res.type('text/xml');
      return res.status(404).send(twiml.toString());
    }

    if (twilioNumber.forwardTo) {
      const dialOptions = {
        timeout: twilioNumber.timeout,
        action: `${baseUrl}/api/twilio/voicemail-fallback/${id}?tenantId=${encodeURIComponent(tenantId)}`,
        method: 'GET',
      };
      if (twilioNumber.enableRecording) dialOptions.record = 'record-from-answer';
      dialOptions.callerId = From || twilioNumber.phoneNumber;

      const dial = twiml.dial(dialOptions);
      dial.number(twilioNumber.forwardTo);
    } else {
      twiml.say('This number is not configured for forwarding. Please contact support.');
      twiml.hangup();
    }

    res.type('text/xml');
    res.send(twiml.toString());
  } catch (error) {
    console.error('[Twilio] getTwiml error:', error.message);
    const twiml = new Twilio.twiml.VoiceResponse();
    twiml.say('An error occurred. Please try again later.');
    res.type('text/xml');
    res.status(500).send(twiml.toString());
  }
};

// ─── voicemailFallback ────────────────────────────────────────────────────────
// @route   GET /api/twilio/voicemail-fallback/:id
// @access  Public (Twilio webhook)
const voicemailFallback = async (req, res) => {
  try {
    const { id } = req.params;
    const tenantId = req.query.tenantId;

    const twiml = new Twilio.twiml.VoiceResponse();
    // [Hydrogen 4] Original: const baseUrl = process.env.PUBLIC_URL || 'https://byocdialer.nksny.com';
    const baseUrl = process.env.PUBLIC_URL || 'https://novadial.nksny.com';

    if (!tenantId) {
      twiml.say('This number is not configured. Goodbye.');
      twiml.hangup();
      res.type('text/xml');
      return res.send(twiml.toString());
    }

    const tenantDb = getTenantDb(tenantId);
    const { TwilioNumber } = getModels(tenantDb);
    const twilioNumber = await TwilioNumber.findById(id);

    if (twilioNumber?.voicemailUrl) {
      twiml.play(`${baseUrl}${twilioNumber.voicemailUrl}`);
    } else {
      twiml.say('Please leave a message after the beep.');
      twiml.record({
        maxLength: 30,
        action: `${baseUrl}/api/twilio/record-voicemail-callback?tenantId=${encodeURIComponent(tenantId)}&numberId=${id}`,
        method: 'POST',
        playBeep: true,
      });
      twiml.say('Thank you for your message. Goodbye.');
    }

    twiml.hangup();
    res.type('text/xml');
    res.send(twiml.toString());
  } catch (error) {
    console.error('[Twilio] voicemailFallback error:', error.message);
    const twiml = new Twilio.twiml.VoiceResponse();
    twiml.say('An error occurred with the voicemail service. Goodbye.');
    twiml.hangup();
    res.type('text/xml');
    res.status(500).send(twiml.toString());
  }
};

// ─── recordVoicemailCallback ──────────────────────────────────────────────────
// @route   POST /api/twilio/record-voicemail-callback
// @access  Public (Twilio webhook)
const recordVoicemailCallback = async (req, res) => {
  const { CallSid, RecordingUrl, RecordingDuration } = req.body;
  const { tenantId } = req.query;

  console.log(`[Twilio] Voicemail recorded for CallSid=${CallSid}, Duration=${RecordingDuration}s, Tenant=${tenantId}`);

  // Future: save RecordingUrl to a VoicemailLog model in the tenant DB
  // const tenantDb = getTenantDb(tenantId);
  // const { CallLog } = getModels(tenantDb);
  // await CallLog.findOneAndUpdate({ callSid: CallSid }, { callRecordingUrl: RecordingUrl });

  const twiml = new Twilio.twiml.VoiceResponse();
  twiml.say('Your message has been received.');
  twiml.hangup();
  res.type('text/xml');
  res.send(twiml.toString());
};

// ─── exportPurchasedNumbers ───────────────────────────────────────────────────
// @route   GET /api/twilio/export
// @access  Private
const exportPurchasedNumbers = async (req, res) => {
  try {
    const { TwilioNumber } = getModels(req.tenantDb);
    const numbers = await TwilioNumber.find()
      .populate('assignedTo', 'firstName lastName')
      .sort({ createdAt: -1 });

    if (numbers.length === 0) return res.status(204).send('No purchased numbers to export.');

    const esc = (f) => {
      if (f == null) return '';
      const s = String(f);
      return (s.includes(',') || s.includes('"') || s.includes('\n'))
        ? `"${s.replace(/"/g, '""')}"`
        : s;
    };

    let csv = 'Phone Number,Friendly Name,Assigned To,Forward To,Enable Recording,Timeout,Voicemail URL,Capabilities,Status,Created At\n';
    numbers.forEach(n => {
      csv += [
        esc(n.phoneNumber), esc(n.friendlyName),
        esc(n.assignedTo ? `${n.assignedTo.firstName} ${n.assignedTo.lastName}` : 'Unassigned'),
        esc(n.forwardTo), esc(n.enableRecording ? 'Yes' : 'No'), esc(n.timeout),
        esc(n.voicemailUrl),
        esc(Object.entries(n.capabilities).filter(([, v]) => v).map(([k]) => k).join(', ')),
        esc(n.status), esc(moment(n.createdAt).format('YYYY-MM-DD HH:mm:ss')),
      ].join(',') + '\n';
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="purchased_twilio_numbers.csv"');
    res.status(200).send(csv);
  } catch (error) {
    console.error('[Twilio] exportPurchasedNumbers error:', error);
    res.status(500).json({ message: 'Error exporting purchased Twilio numbers.', error: error.message });
  }
};

// ─── configureSmsWebhooks ─────────────────────────────────────────────────────
// @route   POST /api/twilio/configure-sms-webhooks
// @access  Private
// Bulk-update smsUrl for all existing numbers (run once per tenant to enable SMS inbox)
const configureSmsWebhooks = async (req, res) => {
  try {
    const { TwilioNumber } = getModels(req.tenantDb);
    const tenantId = req.tenantId;
    // [Hydrogen 4] Original: const baseUrl = process.env.PUBLIC_URL || process.env.TWILIO_WEBHOOK_BASE_URL || 'https://byocdialer.nksny.com';
    const baseUrl = process.env.PUBLIC_URL || process.env.TWILIO_WEBHOOK_BASE_URL || 'https://novadial.nksny.com';
    const smsUrl = `${baseUrl}/api/sms/webhook?tenantId=${encodeURIComponent(tenantId)}`;

    const twilioClient = await getTwilioClient(req.tenantDb);
    const numbers = await TwilioNumber.find({ status: 'active' });

    const results = [];
    for (const num of numbers) {
      try {
        await twilioClient.incomingPhoneNumbers(num.sid).update({ smsUrl, smsMethod: 'POST' });
        results.push({ phoneNumber: num.phoneNumber, status: 'updated' });
      } catch (e) {
        results.push({ phoneNumber: num.phoneNumber, status: 'failed', error: e.message });
      }
    }

    res.status(200).json({
      message: `SMS webhooks configured for ${results.filter(r => r.status === 'updated').length}/${numbers.length} number(s).`,
      smsUrl,
      results,
    });
  } catch (error) {
    console.error('[Twilio] configureSmsWebhooks error:', error.message);
    res.status(500).json({ message: 'Failed to configure SMS webhooks.', error: error.message });
  }
};

module.exports = {
  searchAvailableNumbers,
  purchaseNumbers,
  getPurchasedNumbers,
  syncPurchasedNumbers,
  seedSettingsFromEnv,
  assignNumberToAgent,
  configureCallForwarding,
  getTwiml,
  voicemailFallback,
  recordVoicemailCallback,
  exportPurchasedNumbers,
  configureSmsWebhooks,
};
