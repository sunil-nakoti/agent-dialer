// server/utils/twilioService.js
//
// Tenant-aware Twilio client factory.
// Requires a tenantDb Connection — reads credentials from that tenant's Settings.

'use strict';

const twilio     = require('twilio');
const { getModels } = require('../models/tenantModels');

/**
 * Returns the full Twilio settings object for a tenant (credentials + BYOC SID).
 * Falls back to .env when no DB settings exist (bootstrapping).
 *
 * @param {mongoose.Connection} tenantDb
 * @returns {Promise<{ accountSID: string, authToken: string, byocTrunkSid: string|null }>}
 */
const getTwilioSettings = async (tenantDb) => {
  try {
    const { Setting } = getModels(tenantDb);
    const settings = await Setting.findOne({});

    if (settings && settings.accountSID && settings.authToken) {
      return {
        accountSID:   settings.accountSID,
        authToken:    settings.authToken,
        byocTrunkSid: settings.byocTrunkSid || null,
      };
    }

    // Fallback to environment variables (bootstrapping / no settings saved yet)
    console.warn('[Twilio] No DB settings found for tenant — falling back to .env credentials.');
    return {
      accountSID:   process.env.TWILIO_ACCOUNT_SID || null,
      authToken:    process.env.TWILIO_AUTH_TOKEN  || null,
      byocTrunkSid: null,
    };
  } catch (error) {
    throw new Error(`Failed to load Twilio settings: ${error.message}`);
  }
};

/**
 * Returns a Twilio client initialised with the given tenant's credentials.
 *
 * @param {mongoose.Connection} tenantDb
 * @returns {Promise<Twilio.Twilio>}
 */
const getTwilioClient = async (tenantDb) => {
  const { accountSID, authToken } = await getTwilioSettings(tenantDb);

  if (!accountSID || !authToken) {
    throw new Error(
      'Twilio credentials not found. Add them in Settings or set ' +
      'TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in .env'
    );
  }

  return twilio(accountSID, authToken);
};

module.exports = { getTwilioClient, getTwilioSettings };