// server/utils/compliance.js
//
// Tenant-aware compliance checks.
// All DB queries now use the tenantDb connection passed in from the dialer worker.

'use strict';

const moment = require('moment-timezone');
const { getModels } = require('../models/tenantModels');

/**
 * Runs all compliance checks for a contact before dialing.
 *
 * @param {Object}            contact            - Full Contact document
 * @param {Object}            campaign           - Campaign document (plain object)
 * @param {Object}            complianceSettings - ComplianceSettings document
 * @param {string}            dialingPhoneNumber - E.164 number about to be dialed
 * @param {mongoose.Connection} tenantDb         - Tenant-scoped Mongoose connection
 * @returns {Promise<{ passed: boolean, reason: string, type: string }>}
 */
async function runAllComplianceChecks(contact, campaign, complianceSettings, dialingPhoneNumber, tenantDb) {
  if (!dialingPhoneNumber) {
    return { passed: false, reason: 'Internal error: dialingPhoneNumber not provided.', type: 'System' };
  }

  const { CallLog, ComplianceViolation } = getModels(tenantDb);

  // ── 1. DNC Check ──────────────────────────────────────────────────────────
  if (contact.isDNC) {
    const reason = 'Contact is on Do Not Call list.';
    await _logViolation(ComplianceViolation, contact._id, campaign._id, dialingPhoneNumber, 'DNC', reason);
    return { passed: false, reason, type: 'DNC' };
  }

  // ── 2. Calling Hours — TCPA ───────────────────────────────────────────────
  if (complianceSettings.enforceTcpa) {
    const tz  = (contact.timeZone && moment.tz.zone(contact.timeZone)) ? contact.timeZone : 'America/New_York';
    const now = moment().tz(tz);

    const [sh, sm] = complianceSettings.callingHours.startTime.split(':').map(Number);
    const [eh, em] = complianceSettings.callingHours.endTime.split(':').map(Number);

    const start = now.clone().set({ hour: sh, minute: sm, second: 0, millisecond: 0 });
    const end   = now.clone().set({ hour: eh, minute: em, second: 0, millisecond: 0 });

    if (start.isAfter(end)) end.add(1, 'day'); // overnight window

    if (now.isBefore(start) || now.isAfter(end)) {
      const reason = `Call outside allowed hours (${complianceSettings.callingHours.startTime}–${complianceSettings.callingHours.endTime}) in ${tz}. Current: ${now.format('HH:mm Z')}`;
      await _logViolation(ComplianceViolation, contact._id, campaign._id, dialingPhoneNumber, 'TCPA', reason);
      return { passed: false, reason, type: 'TCPA' };
    }
  }

  // ── 3. Attempt Limits — TCPA / FDCPA ─────────────────────────────────────
  if (complianceSettings.enforceTcpa || complianceSettings.enforceFdcpa) {
    const todayStart = moment().startOf('day').toDate();
    const weekStart  = moment().startOf('week').toDate();

    const baseFilter = { contactId: contact._id, phoneNumber: dialingPhoneNumber };

    const [dailyAttempts, weeklyAttempts, totalAttempts] = await Promise.all([
      CallLog.countDocuments({ ...baseFilter, createdAt: { $gte: todayStart } }),
      CallLog.countDocuments({ ...baseFilter, createdAt: { $gte: weekStart } }),
      CallLog.countDocuments(baseFilter),
    ]);

    if (dailyAttempts >= complianceSettings.dailyAttemptsLimit) {
      const reason = `Daily attempt limit (${complianceSettings.dailyAttemptsLimit}) exceeded for ${dialingPhoneNumber}.`;
      await _logViolation(ComplianceViolation, contact._id, campaign._id, dialingPhoneNumber, 'TCPA', reason);
      return { passed: false, reason, type: 'TCPA' };
    }

    if (weeklyAttempts >= complianceSettings.weeklyAttemptsLimit) {
      const reason = `Weekly attempt limit (${complianceSettings.weeklyAttemptsLimit}) exceeded for ${dialingPhoneNumber}.`;
      await _logViolation(ComplianceViolation, contact._id, campaign._id, dialingPhoneNumber, 'TCPA', reason);
      return { passed: false, reason, type: 'TCPA' };
    }

    if (totalAttempts >= complianceSettings.totalAttemptsLimit) {
      const reason = `Total attempt limit (${complianceSettings.totalAttemptsLimit}) exceeded for ${dialingPhoneNumber}.`;
      await _logViolation(ComplianceViolation, contact._id, campaign._id, dialingPhoneNumber, 'TCPA', reason);
      return { passed: false, reason, type: 'TCPA' };
    }
  }

  return { passed: true, reason: 'All compliance checks passed.', type: 'None' };
}

// ─── Internal helper ──────────────────────────────────────────────────────────
async function _logViolation(ComplianceViolation, contactId, campaignId, phoneNumber, type, reason) {
  try {
    await ComplianceViolation.create({ phoneNumber, type, reason, campaignId, contactId });
    console.warn(`[Compliance] Violation: Contact=${contactId}, Type=${type}, Reason=${reason}`);
  } catch (err) {
    console.error('[Compliance] Failed to log violation:', err.message);
  }
}

module.exports = { runAllComplianceChecks };