// server/controllers/settingController.js
//
// Per-tenant voice provider settings.
// Supports: Twilio (accountSID + authToken + BYOC), Telnyx (API key + connection ID), and Plivo (Auth ID + Auth Token).
'use strict';

const { getModels } = require('../models/tenantModels');
const { verifyPlivoCredentials } = require('../utils/plivoService');

// ─── getSettings ──────────────────────────────────────────────────────────────
exports.getSettings = async (req, res) => {
  try {
    const { Setting } = getModels(req.tenantDb);
    const settings = await Setting.findOne({});

    if (!settings) {
      return res.status(200).json({
        message: 'No settings found. Configure your provider below.',
        provider: 'twilio',
        accountSID: '', authToken: '', byocTrunkSid: null,
        telnyxApiKey: '', telnyxConnectionId: '',
        plivoAuthId: '', plivoAuthToken: '', plivoAppId: '',
      });
    }

    res.status(200).json({
      message:            'Settings retrieved.',
      provider:           settings.provider    || 'twilio',
      // Twilio
      accountSID:         settings.accountSID  || '',
      authToken:          settings.authToken   || '',  // decrypted by Mongoose hook
      byocTrunkSid:       settings.byocTrunkSid || null,
      // Telnyx
      telnyxApiKey:       settings.telnyxApiKey       || '',
      telnyxConnectionId: settings.telnyxConnectionId || '',
      // Plivo
      plivoAuthId:        settings.plivoAuthId        || '',
      plivoAuthToken:     settings.plivoAuthToken     || '',
      plivoAppId:         settings.plivoAppId         || '',
    });
  } catch (error) {
    console.error('[Settings] getSettings error:', error.message);
    res.status(500).json({ message: 'Server error fetching settings.', error: error.message });
  }
};

// ─── saveSettings ─────────────────────────────────────────────────────────────
exports.saveSettings = async (req, res) => {
  const {
    provider = 'twilio',
    // Twilio fields
    accountSID, authToken, byocTrunkSid,
    // Telnyx fields
    telnyxApiKey, telnyxConnectionId,
    // Plivo fields
    plivoAuthId, plivoAuthToken, plivoAppId,
  } = req.body;

  const normalizedProvider = ['twilio', 'telnyx', 'plivo'].includes(String(provider).toLowerCase())
    ? String(provider).toLowerCase()
    : 'twilio';
  const isTelnyx = normalizedProvider === 'telnyx';
  const isPlivo  = normalizedProvider === 'plivo';
  const isTwilio = normalizedProvider === 'twilio';

  // Validate provider-specific required fields
  if (isTwilio) {
    if (!accountSID || accountSID.trim().length < 30) {
      return res.status(400).json({ message: 'Twilio Account SID is required (min 30 chars).' });
    }
    if (!authToken || !authToken.trim()) {
      return res.status(400).json({ message: 'Twilio Auth Token is required.' });
    }
  } else if (isTelnyx) {
    if (!telnyxApiKey || !telnyxApiKey.trim()) {
      return res.status(400).json({ message: 'Telnyx API Key is required.' });
    }
    if (!telnyxConnectionId || !telnyxConnectionId.trim()) {
      return res.status(400).json({ message: 'Telnyx Connection ID is required.' });
    }
  } else if (isPlivo) {
    if (!plivoAuthId || !plivoAuthId.trim()) {
      return res.status(400).json({ message: 'Plivo Auth ID is required.' });
    }
    if (!plivoAuthToken || !plivoAuthToken.trim()) {
      return res.status(400).json({ message: 'Plivo Auth Token is required.' });
    }
  }

  try {
    const { Setting } = getModels(req.tenantDb);
    let settings = await Setting.findOne({});

    const updates = {
      provider: normalizedProvider,
      ...(isTelnyx ? {
        telnyxApiKey:       telnyxApiKey.trim(),
        telnyxConnectionId: telnyxConnectionId.trim(),
      } : isPlivo ? {
        plivoAuthId:    plivoAuthId.trim(),
        plivoAuthToken: plivoAuthToken.trim(),
        plivoAppId:     plivoAppId?.trim() || null,
      } : {
        accountSID:   accountSID.trim(),
        authToken:    authToken.trim(),
        byocTrunkSid: byocTrunkSid?.trim() || null,
      }),
    };

    if (settings) {
      // [Hydrogen 4] Clear cached WebRTC API Key/TwiML App if Twilio Account SID changed
      if (isTwilio && settings.accountSID !== updates.accountSID) {
        updates.twilioApiKeySid = null;
        updates.twilioApiKeySecret = null;
        updates.twilioTwimlAppSid = null;
      }
      Object.assign(settings, updates);
      await settings.save();
    } else {
      // When creating, Twilio fields are required by the schema — supply placeholders for Telnyx/Plivo-only setups
      settings = await Setting.create({
        accountSID:   isTwilio ? accountSID.trim() : 'placeholder_not_used_00000000000',
        authToken:    isTwilio ? authToken.trim()  : 'placeholder_not_used',
        ...updates,
      });
    }

    res.status(200).json({ message: 'Settings saved successfully!', provider: settings.provider });
  } catch (error) {
    console.error('[Settings] saveSettings error:', error.message);
    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: 'Validation Error', errors: Object.values(error.errors).map(e => e.message) });
    }
    res.status(500).json({ message: 'Server error saving settings.', error: error.message });
  }
};

// ─── verifyCredentials ────────────────────────────────────────────────────────
// @route   POST /api/settings/verify
exports.verifyCredentials = async (req, res) => {
  const { provider = 'twilio', accountSID, authToken, telnyxApiKey, plivoAuthId, plivoAuthToken } = req.body;

  if (provider === 'plivo') {
    if (!plivoAuthId || !plivoAuthToken) {
      return res.status(400).json({ success: false, message: 'Plivo Auth ID and Auth Token are required.' });
    }
    try {
      const acct = await verifyPlivoCredentials(plivoAuthId, plivoAuthToken);
      return res.status(200).json({
        success: true,
        message: `Plivo credentials verified!${acct?.name ? ` (${acct.name})` : ''}`,
      });
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error.response?.data?.error || error.message || 'Plivo verification failed.',
      });
    }
  }

  if (provider === 'telnyx') {
    if (!telnyxApiKey) return res.status(400).json({ success: false, message: 'Telnyx API Key is required.' });
    try {
      const telnyx = require('telnyx')(telnyxApiKey);
      // Simple test — fetch account profile
      await telnyx.messaging.profiles.list({ page: { size: 1 } });
      return res.status(200).json({ success: true, message: 'Telnyx API key verified successfully!' });
    } catch (error) {
      return res.status(400).json({ success: false, message: error.message || 'Telnyx verification failed.' });
    }
  }

  // Twilio verify
  if (!accountSID || accountSID.trim().length < 30) return res.status(400).json({ success: false, message: 'Account SID too short.' });
  if (!authToken)  return res.status(400).json({ success: false, message: 'Auth Token required.' });

  try {
    const twilio = require('twilio');
    const client = twilio(accountSID, authToken);
    await client.api.accounts(accountSID).fetch();
    res.status(200).json({ success: true, message: 'Twilio credentials verified successfully!' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message || 'Twilio verification failed.' });
  }
};

