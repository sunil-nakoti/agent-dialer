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

    if (settings) {
      if (settings.accountSID && settings.authToken) {
        return {
          accountSID:   settings.accountSID,
          authToken:    settings.authToken,
          byocTrunkSid: settings.byocTrunkSid || null,
        };
      }
      // Security: never silently leak another account's .env credentials when a tenant Setting exists
      throw new Error(
        'Twilio credentials in your Settings are incomplete or failed to decrypt (check server ENCRYPTION_KEY or re-save in Settings).'
      );
    }

    if (process.env.ALLOW_ENV_TWILIO_FALLBACK === 'true' && process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) {
      console.warn('[Twilio] No DB settings found for tenant — using explicit ALLOW_ENV_TWILIO_FALLBACK .env credentials.');
      return {
        accountSID:   process.env.TWILIO_ACCOUNT_SID,
        authToken:    process.env.TWILIO_AUTH_TOKEN,
        byocTrunkSid: null,
      };
    }

    return {
      accountSID:   null,
      authToken:    null,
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