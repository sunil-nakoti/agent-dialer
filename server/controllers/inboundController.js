// server/controllers/inboundController.js
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  INBOUND CALL CONTROLLER  (Multi-Tenant)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//
//  Two classes of endpoints:
//
//  1. Public Twilio webhooks (handleInboundCall, inboundStatusCallback):
//     - No JWT. Twilio calls these directly.
//     - tenantId is passed as ?tenantId= in the Action URL embedded by
//       saveInboundSetting at the time the setting was created.
//     - Controller calls getTenantDb(tenantId) directly.
//
//  2. Protected management endpoints (getInboundSettings, saveInboundSetting,
//     deleteInboundSetting, getInboundCallLogs):
//     - Standard protect + tenantMiddleware chain.
//     - req.tenantDb is already set by tenantMiddleware.
//     - When building callback URLs, we embed req.tenantId in the URL.
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

'use strict';

const Twilio = require('twilio');
const { getTenantDb } = require('../db/connectionManager');
const { getModels } = require('../models/tenantModels');
// [Hydrogen 4] Exact Services/ case for Linux compatibility (Original: require('../services/agentSimulatorService'))
const agentSimService = require('../Services/agentSimulatorService');

// ─── handleInboundCall ────────────────────────────────────────────────────────
// @route   POST /api/inbound/handle
// @access  Public (Twilio webhook)
exports.handleInboundCall = async (req, res) => {
  const { From, To, CallSid } = req.body;
  const tenantId = req.query.tenantId; // Embedded in the Twilio webhook URL

  console.log(`[Inbound] Incoming call: From=${From}, To=${To}, SID=${CallSid}, Tenant=${tenantId}`);

  const voiceResponse = new Twilio.twiml.VoiceResponse();

  if (!tenantId) {
    console.error('[Inbound] No tenantId in webhook URL — cannot route call.');
    voiceResponse.say('This number is not configured. Goodbye.');
    voiceResponse.hangup();
    res.type('text/xml');
    return res.send(voiceResponse.toString());
  }

  try {
    const tenantDb = getTenantDb(tenantId);
    const { InboundSetting, InboundCallLog, TwilioNumber, BulkvsNumber } = getModels(tenantDb);

    // Detect which type of number received the call (for the combined log)
    const [twilioMatch, bulkvsMatch] = await Promise.all([
      TwilioNumber.findOne({ phoneNumber: To }).lean(),
      BulkvsNumber.findOne({ phoneNumber: To }).lean(),
    ]);
    const numberType = twilioMatch ? 'twilio' : bulkvsMatch ? 'bulkvs' : 'unknown';

    const setting = await InboundSetting.findOne({ twilioNumber: To });

    // === Agent Simulator AI Routing ===
    // [Hydrogen 4] Original skipped isActive check and InboundCallLog insert:
    // if (setting && setting.agentSimEnabled && setting.agentSimAgentId) {
    if (setting && setting.isActive !== false && setting.agentSimEnabled && setting.agentSimAgentId) {
      try {
        const cfg = await agentSimService.getAgentSimulatorConfig(tenantDb);
        if (cfg) {
          console.log('[Inbound] AI Agent routing: agentId=' + setting.agentSimAgentId);
          await InboundCallLog.create({
            from: From, to: To,
            forwardedTo: 'AI Agent (' + setting.agentSimAgentId + ')',
            callSid: CallSid,
            numberType,
            status: 'forwarded',
          }).catch(err => console.error('[Inbound][Hydrogen 4] Failed to log AI call:', err.message));
          const aiResp = new Twilio.twiml.VoiceResponse();
          aiResp.redirect(
            cfg.baseUrl + '/api/twilio/incoming-call' +
            '?apiKey=' + encodeURIComponent(cfg.apiKey) +
            '&agentId=' + encodeURIComponent(setting.agentSimAgentId) +
            '&from=' + encodeURIComponent(From || '') +
            '&to=' + encodeURIComponent(To || '')
          );
          res.type('text/xml');
          return res.send(aiResp.toString());
        }
      } catch (aiErr) {
        console.error('[Inbound] Agent Simulator routing error:', aiErr.message);
      }
    }
    // === End Agent Simulator routing ===

    if (!setting || !setting.isActive) {
      console.warn(`[Inbound] No active setting for ${To} (tenant=${tenantId}). Hanging up.`);
      voiceResponse.hangup();

      await InboundCallLog.create({
        from: From, to: To, forwardedTo: null,
        callSid: CallSid,
        numberType,
        status: setting ? 'inactive' : 'no-setting',
      }).catch(err => console.error('[Inbound] Failed to log call:', err.message));

      res.type('text/xml');
      return res.send(voiceResponse.toString());
    }

    // Build the status callback URL with tenantId embedded
    // [Hydrogen 4] Original: const baseUrl = process.env.TWILIO_WEBHOOK_BASE_URL || process.env.PUBLIC_URL || 'https://byocdialer.nksny.com';
    const baseUrl = process.env.TWILIO_WEBHOOK_BASE_URL || process.env.PUBLIC_URL || 'https://novadial.nksny.com';
    const statusCallbackUrl =
      `${baseUrl}/api/inbound/status-callback` +
      `?tenantId=${encodeURIComponent(tenantId)}` +
      `&CallSid=${encodeURIComponent(CallSid)}` +
      `&forwardedTo=${encodeURIComponent(setting.forwardTo)}` +
      `&from=${encodeURIComponent(From)}` +
      `&to=${encodeURIComponent(To)}`;

    const dial = voiceResponse.dial({
      callerId: To,
      action: statusCallbackUrl,
      method: 'POST',
      timeout: 30,
    });
    dial.number(setting.forwardTo);

    await InboundCallLog.create({
      from: From, to: To,
      forwardedTo: setting.forwardTo,
      callSid: CallSid,
      numberType,
      status: 'forwarded',
    }).catch(err => console.error('[Inbound] Failed to log forwarded call:', err.message));

    console.log(`[Inbound] Forwarding ${From} → ${setting.forwardTo} (tenant=${tenantId})`);

    res.type('text/xml');
    return res.send(voiceResponse.toString());

  } catch (error) {
    console.error('[Inbound] Error handling inbound call:', error);
    voiceResponse.hangup();
    res.type('text/xml');
    return res.send(voiceResponse.toString());
  }
};

// ─── inboundStatusCallback ────────────────────────────────────────────────────
// @route   POST /api/inbound/status-callback
// @access  Public (Twilio webhook)
exports.inboundStatusCallback = async (req, res) => {
  const { DialCallStatus, DialCallDuration, CallSid } = req.body;
  const { tenantId } = req.query; // Embedded in the action URL by handleInboundCall

  console.log(`[Inbound] Status callback: CallSid=${CallSid}, Status=${DialCallStatus}, Tenant=${tenantId}`);

  if (!tenantId) {
    console.warn('[Inbound] inboundStatusCallback: missing tenantId in query.');
    return res.status(200).send(); // Don't fail — Twilio retries if we return an error
  }

  try {
    const tenantDb = getTenantDb(tenantId);
    const { InboundCallLog } = getModels(tenantDb);

    await InboundCallLog.findOneAndUpdate(
      { callSid: CallSid },
      {
        status: DialCallStatus || 'completed',
        duration: parseInt(DialCallDuration || '0', 10),
      },
      { new: true }
    );
  } catch (err) {
    console.error('[Inbound] Failed to update call log status:', err.message);
  }

  res.status(200).send();
};

// ─── getInboundSettings ───────────────────────────────────────────────────────
// @route   GET /api/inbound/settings
// @access  Private
exports.getInboundSettings = async (req, res) => {
  try {
    const { InboundSetting } = getModels(req.tenantDb);
    const settings = await InboundSetting.find().sort({ createdAt: -1 });
    res.status(200).json({ settings });
  } catch (error) {
    console.error('[Inbound] getInboundSettings error:', error);
    res.status(500).json({ message: 'Failed to fetch inbound settings.' });
  }
};

// ─── saveInboundSetting ───────────────────────────────────────────────────────
// @route   POST /api/inbound/settings
// @access  Private
//
// KEY: When we build the Twilio webhook URLs for this number, we embed
//      ?tenantId=<req.tenantId> so the public webhook handler can identify
//      the correct tenant DB without a JWT.
exports.saveInboundSetting = async (req, res) => {
  const { twilioNumber, forwardTo, isActive, label, agentSimEnabled, agentSimAgentId } = req.body;

  // [Hydrogen 4] Allow saving inbound config when AI Agent is enabled even without forwardTo fallback
  // if (!twilioNumber || !forwardTo) {
  //   return res.status(400).json({ message: 'twilioNumber and forwardTo are required.' });
  // }
  if (!twilioNumber || (!forwardTo && !(agentSimEnabled && agentSimAgentId))) {
    return res.status(400).json({ message: 'twilioNumber and either forwardTo or an assigned AI Agent are required.' });
  }

  try {
    const { InboundSetting } = getModels(req.tenantDb);
    const tenantId = req.tenantId; // Set by tenantMiddleware

    // Build webhook URLs with tenantId embedded
    // [Hydrogen 4] Original: const baseUrl = process.env.TWILIO_WEBHOOK_BASE_URL || process.env.PUBLIC_URL || 'https://byocdialer.nksny.com';
    const baseUrl = process.env.TWILIO_WEBHOOK_BASE_URL || process.env.PUBLIC_URL || 'https://novadial.nksny.com';
    const handleUrl = `${baseUrl}/api/inbound/handle?tenantId=${encodeURIComponent(tenantId)}`;

    const setting = await InboundSetting.findOneAndUpdate(
      { twilioNumber },
      {
        // [Hydrogen 4] Fallback empty string if only AI Agent is set
        // forwardTo,
        forwardTo: forwardTo || '',
        isActive: isActive !== undefined ? isActive : true,
        label: label || '',
        // Store the webhook URL so callers know what URL Twilio is configured with
        webhookUrl: handleUrl,
        // Agent Simulator AI routing
        agentSimEnabled: agentSimEnabled || false,
        agentSimAgentId: agentSimAgentId || null,
      },
      { new: true, upsert: true, runValidators: true }
    );

    res.status(200).json({ message: 'Inbound setting saved.', setting, webhookUrl: handleUrl });
  } catch (error) {
    console.error('[Inbound] saveInboundSetting error:', error);
    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: error.message });
    }
    res.status(500).json({ message: 'Failed to save inbound setting.', error: error.message });
  }
};

// ─── deleteInboundSetting ─────────────────────────────────────────────────────
// @route   DELETE /api/inbound/settings/:id
// @access  Private
exports.deleteInboundSetting = async (req, res) => {
  try {
    const { InboundSetting } = getModels(req.tenantDb);
    await InboundSetting.findByIdAndDelete(req.params.id);
    res.status(200).json({ message: 'Setting deleted.' });
  } catch (error) {
    res.status(500).json({ message: 'Failed to delete setting.' });
  }
};

// ─── getInboundCallLogs ───────────────────────────────────────────────────────
// @route   GET /api/inbound/logs
// @access  Private
exports.getInboundCallLogs = async (req, res) => {
  try {
    const { InboundCallLog } = getModels(req.tenantDb);

    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;  // default 20 — recent first
    const skip = (page - 1) * limit;

    // Optional filters
    const filter = {};
    if (req.query.numberType && ['twilio', 'bulkvs', 'unknown'].includes(req.query.numberType)) {
      filter.numberType = req.query.numberType;
    }
    if (req.query.search) {
      const re = new RegExp(req.query.search.trim(), 'i');
      filter.$or = [{ from: re }, { to: re }, { forwardedTo: re }];
    }

    const [logs, total] = await Promise.all([
      InboundCallLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      InboundCallLog.countDocuments(filter),
    ]);

    res.status(200).json({
      logs,
      total,
      totalPages: Math.ceil(total / limit),
      currentPage: page,
    });
  } catch (error) {
    console.error('[Inbound] getInboundCallLogs error:', error);
    res.status(500).json({ message: 'Failed to fetch inbound call logs.' });
  }
};
