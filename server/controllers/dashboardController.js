// server/controllers/dashboardController.js
//
// All aggregation queries are now scoped to the authenticated admin's tenant
// database. No cross-tenant data leakage is possible because every model is
// fetched from req.tenantDb.

'use strict';

const { getModels } = require('../models/tenantModels');

/**
 * @desc  Get all dashboard statistics for the authenticated admin's tenant
 * @route GET /api/dashboard/stats
 * @access Private
 */
exports.getDashboardStats = async (req, res) => {
  try {
    const {
      CallLog,
      Agent,
      Campaign,
      VoiceDialerLog,
      ComplianceViolation,
    } = getModels(req.tenantDb);

    // ── Call statistics ──────────────────────────────────────────────────────
    const [
      activeCallsCount,
      connectedAgentsCount,
      totalCallDurationResult,
      failedCallsCount,
    ] = await Promise.all([
      CallLog.countDocuments({ status: { $in: ['dialing', 'ringing', 'answered'] } }),
      Agent.countDocuments({ status: 'online' }),
      CallLog.aggregate([
        { $match: { status: 'completed', callDuration: { $exists: true, $ne: null } } },
        { $group: { _id: null, total: { $sum: '$callDuration' }, count: { $sum: 1 } } },
      ]),
      CallLog.countDocuments({ status: { $in: ['failed', 'no-answer', 'busy', 'canceled'] } }),
    ]);

    const avgCallDurationSeconds = totalCallDurationResult.length > 0
      ? Math.round(totalCallDurationResult[0].total / totalCallDurationResult[0].count)
      : 0;

    // ── Campaign overview ────────────────────────────────────────────────────
    const [totalCampaigns, runningCampaigns, pausedCampaigns, completedCampaigns, runningCampaignsForCPM] =
      await Promise.all([
        Campaign.countDocuments(),
        Campaign.countDocuments({ status: 'running' }),
        Campaign.countDocuments({ status: 'paused' }),
        Campaign.countDocuments({ status: 'completed' }),
        Campaign.find({ status: 'running' }, 'callsPerMinute').lean(),
      ]);

    let aggregatedCPM = 0;
    if (runningCampaignsForCPM.length > 0) {
      const sumCPM = runningCampaignsForCPM.reduce((sum, c) => sum + c.callsPerMinute, 0);
      aggregatedCPM = Math.round(sumCPM / runningCampaignsForCPM.length);
    }

    // ── Compliance statistics ────────────────────────────────────────────────
    const [complianceViolationsCount, dncBlockedCount, complianceBlockedCount] = await Promise.all([
      ComplianceViolation.countDocuments(),
      VoiceDialerLog.countDocuments({ status: 'dnc-blocked' }),
      VoiceDialerLog.countDocuments({ status: 'compliance-blocked' }),
    ]);

    res.status(200).json({
      message: 'Dashboard statistics retrieved successfully.',
      stats: {
        calls: {
          active:                activeCallsCount,
          connectedAgents:       connectedAgentsCount,
          avgCallDurationSeconds,
          failed:                failedCallsCount,
        },
        campaigns: {
          total:     totalCampaigns,
          running:   runningCampaigns,
          paused:    pausedCampaigns,
          completed: completedCampaigns,
        },
        compliance: {
          violations:        complianceViolationsCount,
          dncBlocked:        dncBlockedCount,
          complianceBlocked: complianceBlockedCount,
        },
        system: {
          aggregatedCPM,
        },
        sms: { sent: 0, delivered: 0, failed: 0, queued: 0 },
      },
    });
  } catch (error) {
    console.error('[Dashboard] getDashboardStats error:', error);
    res.status(500).json({ message: 'Server error while fetching dashboard statistics.', error: error.message });
  }
};