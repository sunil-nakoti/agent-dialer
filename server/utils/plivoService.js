// server/utils/plivoService.js
//
// Per-tenant Plivo REST API v1 & Plivo XML helpers.
// Keeps every tenant's Plivo Auth ID & Auth Token strictly isolated to req.tenantDb.
'use strict';

const axios = require('axios');
const { getModels } = require('../models/tenantModels');

const PLIVO_API_BASE = 'https://api.plivo.com/v1/Account';

const buildPlivoAuthHeader = (authId, authToken) =>
  `Basic ${Buffer.from(`${authId}:${authToken}`).toString('base64')}`;

const escapeXml = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/**
 * Retrieve Plivo credentials ONLY from this tenant's Setting document.
 * @param {mongoose.Connection} tenantDb
 */
const getPlivoSettings = async (tenantDb) => {
  if (!tenantDb) return { authId: null, authToken: null, appId: null };
  const { Setting } = getModels(tenantDb);
  const settings = await Setting.findOne({});
  return {
    authId:    settings?.plivoAuthId?.trim() || null,
    authToken: settings?.plivoAuthToken?.trim() || null,
    appId:     settings?.plivoAppId?.trim() || null,
  };
};

/**
 * Verify a candidate Plivo Auth ID + Auth Token against Plivo Account API.
 */
const verifyPlivoCredentials = async (authId, authToken) => {
  if (!authId || !authToken) {
    throw new Error('Plivo Auth ID and Auth Token are required.');
  }
  const cleanId = String(authId).trim();
  const cleanToken = String(authToken).trim();
  const res = await axios.get(`${PLIVO_API_BASE}/${encodeURIComponent(cleanId)}/`, {
    headers: { Authorization: buildPlivoAuthHeader(cleanId, cleanToken) },
    timeout: 10000,
  });
  return res.data;
};

/**
 * Paginate through Plivo account phone numbers (Plivo v1 Number API caps limit at 20).
 */
const listPlivoNumbers = async (authId, authToken, maxNumbers = 500) => {
  const cleanId = String(authId || '').trim();
  const cleanToken = String(authToken || '').trim();
  if (!cleanId || !cleanToken) throw new Error('Plivo credentials missing.');

  const all = [];
  let offset = 0;
  const limit = 20;

  while (all.length < maxNumbers) {
    const res = await axios.get(
      `${PLIVO_API_BASE}/${encodeURIComponent(cleanId)}/Number/?limit=${limit}&offset=${offset}`,
      {
        headers: { Authorization: buildPlivoAuthHeader(cleanId, cleanToken) },
        timeout: 12000,
      }
    );
    const objs = Array.isArray(res.data?.objects) ? res.data.objects : [];
    all.push(...objs);
    if (!res.data?.meta?.next || objs.length < limit) break;
    offset += limit;
  }

  return all;
};

/**
 * Initiate an outbound call through Plivo REST v1.
 * Returns normalized { sid, status } matching Twilio/Telnyx callProvider contract.
 */
const makePlivoCall = async (tenantDb, params) => {
  const { authId, authToken } = await getPlivoSettings(tenantDb);
  if (!authId || !authToken) {
    throw new Error('Plivo credentials not configured. Add Auth ID and Auth Token in Settings.');
  }

  const answerUrl = params.url || params.answerUrl;
  if (!answerUrl) {
    throw new Error('Plivo call requires an answer URL.');
  }

  const payload = {
    from:          params.from,
    to:            params.to,
    answer_url:    answerUrl,
    answer_method: params.urlMethod || 'POST',
    ...(params.statusCallback ? {
      hangup_url:    params.statusCallback,
      hangup_method: 'POST',
    } : {}),
    ...(params.machineDetection && params.asyncAmdStatusCallback ? {
      machine_detection:        'true',
      machine_detection_time:   7000,
      machine_detection_url:    params.asyncAmdStatusCallback,
      machine_detection_method: 'POST',
    } : {}),
  };

  const res = await axios.post(
    `${PLIVO_API_BASE}/${encodeURIComponent(authId)}/Call/`,
    payload,
    {
      headers: {
        Authorization: buildPlivoAuthHeader(authId, authToken),
        'Content-Type': 'application/json',
      },
      timeout: 15000,
    }
  );

  const uuidRaw = res.data?.request_uuid;
  const sid = Array.isArray(uuidRaw) ? uuidRaw[0] : (uuidRaw || res.data?.api_id);
  return { sid, status: 'queued' };
};

/**
 * Fetch completed call details (duration & cost) from Plivo Call Detail API.
 */
const fetchPlivoCallDetails = async (tenantDb, callUuid) => {
  try {
    const { authId, authToken } = await getPlivoSettings(tenantDb);
    if (!authId || !authToken || !callUuid) return null;

    const res = await axios.get(
      `${PLIVO_API_BASE}/${encodeURIComponent(authId)}/Call/${encodeURIComponent(callUuid)}/`,
      {
        headers: { Authorization: buildPlivoAuthHeader(authId, authToken) },
        timeout: 8000,
      }
    );
    const d = res.data || {};
    return {
      status:    d.call_state || null,
      price:     d.total_amount !== undefined && d.total_amount !== null ? Math.abs(parseFloat(d.total_amount)) : null,
      duration:  d.call_duration !== undefined && d.call_duration !== null ? parseInt(d.call_duration, 10) : null,
      direction: d.call_direction || 'outbound',
    };
  } catch {
    return null;
  }
};

/**
 * Transfer/redirect an active Plivo call's A-leg to a new Plivo XML URL.
 */
const updatePlivoCall = async (tenantDb, callUuid, alegUrl) => {
  const { authId, authToken } = await getPlivoSettings(tenantDb);
  if (!authId || !authToken || !callUuid || !alegUrl) return null;

  const res = await axios.post(
    `${PLIVO_API_BASE}/${encodeURIComponent(authId)}/Call/${encodeURIComponent(callUuid)}/`,
    { legs: 'aleg', aleg_url: alegUrl, aleg_method: 'POST' },
    {
      headers: {
        Authorization: buildPlivoAuthHeader(authId, authToken),
        'Content-Type': 'application/json',
      },
      timeout: 10000,
    }
  );
  return res.data;
};

/**
 * Send an outbound SMS through Plivo REST v1 Message API.
 */
const sendPlivoSms = async (tenantDb, { from, to, body, url = null }) => {
  const { authId, authToken } = await getPlivoSettings(tenantDb);
  if (!authId || !authToken) {
    throw new Error('Plivo credentials not configured in Settings.');
  }

  const res = await axios.post(
    `${PLIVO_API_BASE}/${encodeURIComponent(authId)}/Message/`,
    {
      src:  from,
      dst:  to,
      text: body,
      ...(url ? { url, method: 'POST' } : {}),
    },
    {
      headers: {
        Authorization: buildPlivoAuthHeader(authId, authToken),
        'Content-Type': 'application/json',
      },
      timeout: 12000,
    }
  );

  const rawUuid = res.data?.message_uuid;
  const sid = Array.isArray(rawUuid) ? rawUuid[0] : (rawUuid || res.data?.api_id || `plivo_${Date.now()}`);
  return { sid, status: 'sent' };
};

// ─── Plivo XML Builders ───────────────────────────────────────────────────────

const buildPlivoSpeakHangupXml = (text, voice = 'Polly.Amy') =>
  `<Response><Speak voice="${escapeXml(voice)}">${escapeXml(text)}</Speak><Hangup/></Response>`;

const buildPlivoPlayHangupXml = (mp3Url) =>
  `<Response><Play>${escapeXml(mp3Url)}</Play><Hangup/></Response>`;

const buildPlivoDialXml = ({
  callerId,
  number,
  actionUrl = '',
  recordingCallbackUrl = '',
  timeout = 35,
  introText = '',
  voice = 'Polly.Amy',
}) => {
  const parts = ['<Response>'];
  if (introText) {
    parts.push(`<Speak voice="${escapeXml(voice)}">${escapeXml(introText)}</Speak>`);
  }
  if (recordingCallbackUrl) {
    parts.push(
      `<Record action="${escapeXml(recordingCallbackUrl)}" callbackUrl="${escapeXml(recordingCallbackUrl)}" callbackMethod="POST" redirect="false" startOnDialAnswer="true" fileFormat="mp3" maxLength="3600"/>`
    );
  }
  const dialAttrs = [
    `callerId="${escapeXml(callerId)}"`,
    `timeout="${timeout}"`,
    ...(actionUrl ? [`action="${escapeXml(actionUrl)}"`, 'method="POST"'] : []),
  ].join(' ');
  parts.push(`<Dial ${dialAttrs}><Number>${escapeXml(number)}</Number></Dial>`);
  parts.push('</Response>');
  return parts.join('');
};

const buildPlivoGetInputXml = ({
  actionUrl,
  inputType = 'dtmf speech',
  speakText = '',
  playUrl = '',
  voice = 'Polly.Joanna-Neural',
  numDigits = null,
  executionTimeout = 12,
  speechEndTimeout = 2,
  language = 'en-US',
  speechModel = 'phone_call',
  recordCallbackUrl = '',
  fallbackText = '',
}) => {
  const parts = ['<Response>'];
  if (recordCallbackUrl) {
    parts.push(
      `<Record action="${escapeXml(recordCallbackUrl)}" callbackUrl="${escapeXml(recordCallbackUrl)}" callbackMethod="POST" redirect="false" recordSession="true" fileFormat="mp3" maxLength="3600"/>`
    );
  }
  const attrs = [
    `action="${escapeXml(actionUrl)}"`,
    'method="POST"',
    `inputType="${escapeXml(inputType)}"`,
    `executionTimeout="${executionTimeout}"`,
    'redirect="true"',
  ];
  if (inputType.includes('speech')) {
    attrs.push(`language="${escapeXml(language)}"`);
    attrs.push(`speechModel="${escapeXml(speechModel)}"`);
    attrs.push(`speechEndTimeout="${speechEndTimeout}"`);
  }
  if (numDigits) {
    attrs.push(`numDigits="${numDigits}"`);
  }
  parts.push(`<GetInput ${attrs.join(' ')}>`);
  if (playUrl) {
    parts.push(`<Play>${escapeXml(playUrl)}</Play>`);
  }
  if (speakText) {
    parts.push(`<Speak voice="${escapeXml(voice)}">${escapeXml(speakText)}</Speak>`);
  }
  parts.push('</GetInput>');
  if (fallbackText) {
    parts.push(`<Speak voice="${escapeXml(voice)}">${escapeXml(fallbackText)}</Speak>`);
  }
  parts.push('<Hangup/>');
  parts.push('</Response>');
  return parts.join('');
};

module.exports = {
  buildPlivoAuthHeader,
  escapeXml,
  getPlivoSettings,
  verifyPlivoCredentials,
  listPlivoNumbers,
  makePlivoCall,
  fetchPlivoCallDetails,
  updatePlivoCall,
  sendPlivoSms,
  buildPlivoSpeakHangupXml,
  buildPlivoPlayHangupXml,
  buildPlivoDialXml,
  buildPlivoGetInputXml,
};
