// server/utils/telnyxService.js
//
// Tenant-aware Telnyx client factory.
// Uses Telnyx's TeXML-compatible voice API — same webhook XML as Twilio.
//
'use strict';

const { getModels } = require('../models/tenantModels');

/**
 * Returns the Telnyx settings for a tenant from their Settings document.
 * @param {mongoose.Connection} tenantDb
 */
const getTelnyxSettings = async (tenantDb) => {
  const { Setting } = getModels(tenantDb);
  const settings = await Setting.findOne({});

  if (settings && settings.telnyxApiKey) {
    return {
      apiKey:       settings.telnyxApiKey,
      connectionId: settings.telnyxConnectionId || null,
      appId:        settings.telnyxAppId        || null, // SIP Connection or TeXML App ID
    };
  }

  // Fallback to .env
  console.warn('[Telnyx] No DB settings — falling back to .env credentials.');
  return {
    apiKey:       process.env.TELNYX_API_KEY        || null,
    connectionId: process.env.TELNYX_CONNECTION_ID  || null,
    appId:        process.env.TELNYX_APP_ID          || null,
  };
};

/**
 * Creates and returns a Telnyx SDK client for the given tenant.
 * @param {mongoose.Connection} tenantDb
 */
const getTelnyxClient = async (tenantDb) => {
  const { apiKey } = await getTelnyxSettings(tenantDb);
  if (!apiKey) {
    throw new Error(
      'Telnyx API key not found. Add TELNYX_API_KEY in .env or via Settings → Provider.'
    );
  }
  // Telnyx SDK is initialised on each call (lightweight — no HTTP round-trip at init)
  const telnyx = require('telnyx')(apiKey);
  return telnyx;
};

/**
 * Places an outbound call via Telnyx TeXML.
 *
 * Telnyx TeXML works identically to Twilio — the `url` param is fetched and
 * the server returns TwiML/TeXML XML. The status_callback receives the same
 * lifecycle events (initiated, ringing, answered, completed).
 *
 * @param {object} tenantDb
 * @param {object} params
 * @param {string} params.to             - E.164 destination number
 * @param {string} params.from           - E.164 caller ID
 * @param {string} params.url            - TeXML webhook URL (same as Twilio url param)
 * @param {string} params.statusCallback - Status webhook URL
 * @param {string} params.recordingStatusCallback
 * @returns {Promise<{ sid: string, status: string }>}
 */
const makeTelnyxCall = async (tenantDb, { to, from, url, statusCallback, recordingStatusCallback }) => {
  const settings = await getTelnyxSettings(tenantDb);
  if (!settings.apiKey) throw new Error('Telnyx API key not configured.');

  const telnyx = require('telnyx')(settings.apiKey);

  // Telnyx Call Control — create call with a TeXML application
  // `connection_id` is the TeXML App or SIP Connection ID configured in Telnyx portal
  const callParams = {
    connection_id:              settings.connectionId || settings.appId,
    to,
    from,
    // TeXML-compatible: Telnyx fetches this URL and reads the XML response
    webhook_url:                url,
    webhook_url_method:         'GET',
    // Status updates
    status_callback:            statusCallback,
    status_callback_method:     'POST',
    status_callback_event:      ['initiated', 'ringing', 'answered', 'completed'],
    // Recording
    ...(recordingStatusCallback ? {
      record:                         true,
      recording_status_callback:      recordingStatusCallback,
      recording_status_callback_method: 'POST',
    } : {}),
  };

  if (!callParams.connection_id) {
    throw new Error(
      'Telnyx Connection ID not configured. Add telnyxConnectionId in Settings → Provider.'
    );
  }

  const { data: call } = await telnyx.calls.create(callParams);

  // Normalise to Twilio-compatible shape so the caller can treat both the same
  return {
    sid:    call.call_control_id || call.call_leg_id || call.id,
    status: call.state || 'initiated',
  };
};

module.exports = { getTelnyxClient, getTelnyxSettings, makeTelnyxCall };
