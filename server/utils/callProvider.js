// server/utils/callProvider.js
//
// Provider-agnostic call abstraction.
// Checks the tenant's Settings.provider and routes to the correct SDK.
//
// Supported providers:
//   'twilio'  — Twilio REST API (default, existing behaviour)
//   'telnyx'  — Telnyx Call Control + TeXML
//   'plivo'   — Plivo REST API v1 + Plivo XML
//
// All return the same shape: { sid, status }
//
'use strict';

const { getModels }      = require('../models/tenantModels');
const { getTwilioSettings } = require('./twilioService');
const { makeTelnyxCall }    = require('./telnyxService');
const { makePlivoCall, fetchPlivoCallDetails, updatePlivoCall } = require('./plivoService');

/**
 * Determines which provider this tenant uses (or explicit callerId carrier).
 * @param {mongoose.Connection} tenantDb
 * @returns {Promise<'twilio'|'telnyx'|'plivo'>}
 */
const getProvider = async (tenantDb) => {
  try {
    const { Setting } = getModels(tenantDb);
    const s = await Setting.findOne({}).lean();
    if (s && s.provider) return s.provider.toLowerCase();
  } catch {}
  return 'twilio'; // safe default
};

/**
 * Place an outbound call using whatever provider the tenant has configured.
 *
 * @param {mongoose.Connection} tenantDb
 * @param {object} params
 * @param {string} params.to                        E.164 destination
 * @param {string} params.from                      E.164 caller ID
 * @param {string} params.url                       Webhook URL (TwiML/TeXML served here)
 * @param {string} params.statusCallback            Call status webhook
 * @param {string} params.recordingStatusCallback   Recording webhook (optional)
 * @param {string} [params.twiml]                   Inline TwiML (Twilio only — for manual calls)
 * @param {boolean} [params.record]
 * @param {string} [params.machineDetection]        AMD (Twilio only)
 * @param {string} [params.asyncAmdStatusCallback]  AMD callback (Twilio only)
 * @returns {Promise<{ sid: string, status: string }>}
 */
const makeCall = async (tenantDb, params) => {
  const provider = params.provider || await getProvider(tenantDb);
  console.log(`[CallProvider] Provider=${provider}, to=${params.to}`);

  if (provider === 'telnyx') {
    return await makeTelnyxCall(tenantDb, params);
  }
  if (provider === 'plivo') {
    return await makePlivoCall(tenantDb, params);
  }

  // ─── Default: Twilio ─────────────────────────────────────────────────────
  const settings = await getTwilioSettings(tenantDb);
  if (!settings.accountSID || !settings.authToken) {
    throw new Error('Twilio credentials not configured. Add them in Settings.');
  }

  const twilio = require('twilio');
  const client = twilio(settings.accountSID, settings.authToken);

  const callPayload = {
    to:                   params.to,
    from:                 params.from,
    statusCallback:       params.statusCallback,
    statusCallbackMethod: 'POST',
    statusCallbackEvent:  ['initiated', 'ringing', 'answered', 'completed'],
    record:               params.record !== false, // record by default
  };

  if (params.url) {
    callPayload.url    = params.url;
    callPayload.method = params.urlMethod || 'POST';
  }
  if (params.twiml) callPayload.twiml  = params.twiml;

  if (params.recordingStatusCallback) {
    callPayload.recordingStatusCallback       = params.recordingStatusCallback;
    callPayload.recordingStatusCallbackMethod = 'POST';
  }

  if (params.machineDetection) {
    callPayload.machineDetection           = params.machineDetection;
    callPayload.asyncAmd                   = 'true';
    callPayload.asyncAmdStatusCallback     = params.asyncAmdStatusCallback;
    callPayload.asyncAmdStatusCallbackMethod = 'POST';
  }

  if (settings.byocTrunkSid) {
    callPayload.byocTrunkSid = settings.byocTrunkSid;
  }

  const call = await client.calls.create(callPayload);
  return { sid: call.sid, status: call.status };
};

/**
 * Fetch call details (cost, duration) on completion — provider-aware.
 * Returns null if not supported or on error.
 * @param {mongoose.Connection} tenantDb
 * @param {string} callSid
 */
const fetchCallDetails = async (tenantDb, callSid) => {
  const provider = await getProvider(tenantDb);
  if (provider === 'telnyx') {
    // Telnyx doesn't expose per-call cost via API yet — return null gracefully
    return null;
  }
  if (provider === 'plivo') {
    return await fetchPlivoCallDetails(tenantDb, callSid);
  }

  try {
    const settings = await getTwilioSettings(tenantDb);
    const twilio = require('twilio');
    const client = twilio(settings.accountSID, settings.authToken);
    const details = await client.calls(callSid).fetch();
    return {
      status:    details.status || null,
      price:     details.price ? Math.abs(parseFloat(details.price)) : null,
      duration:  details.duration !== undefined && details.duration !== null ? parseInt(details.duration, 10) : null,
      direction: details.direction,
    };
  } catch {
    return null;
  }
};

/**
 * Update a live call (e.g. redirect to voicemail TwiML).
 * Telnyx equivalent uses Call Control `speak` + `hangup` commands.
 * @param {mongoose.Connection} tenantDb
 * @param {string} callSid
 * @param {string} twiml  inline TwiML/TeXML
 */
const updateCall = async (tenantDb, callSid, twimlOrUrl) => {
  const provider = await getProvider(tenantDb);
  if (provider === 'telnyx') {
    // Telnyx doesn't support inline TwiML update via API in the same way.
    // For now, log and skip — voicemail drop is a Twilio-only feature.
    console.log(`[CallProvider] Telnyx: inline call update not supported yet for ${callSid}`);
    return;
  }
  if (provider === 'plivo') {
    if (String(twimlOrUrl || '').startsWith('http')) {
      return await updatePlivoCall(tenantDb, callSid, twimlOrUrl);
    }
    console.log(`[CallProvider] Plivo updateCall requires aleg_url for ${callSid}`);
    return;
  }

  const settings = await getTwilioSettings(tenantDb);
  const twilio   = require('twilio');
  const client   = twilio(settings.accountSID, settings.authToken);
  await client.calls(callSid).update({ twiml: twimlOrUrl });
};

module.exports = { makeCall, fetchCallDetails, updateCall, getProvider };
