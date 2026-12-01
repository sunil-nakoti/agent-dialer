// server/controllers/complianceController.js
//
// All queries are now scoped to the authenticated tenant's database via req.tenantDb.
// ensureGlobalSettings uses req.tenantDb (set by tenantMiddleware, which runs before it
// in compliance.js router.use()).

'use strict';

const moment = require('moment-timezone');
const { getModels } = require('../models/tenantModels');

// ─── ensureGlobalSettings ─────────────────────────────────────────────────────
// Middleware: guarantees a single ComplianceSettings document exists per tenant.
// Runs after protect + tenantMiddleware (so req.tenantDb is available).
const ensureGlobalSettings = async (req, res, next) => {
  try {
    const { ComplianceSettings } = getModels(req.tenantDb);
    await ComplianceSettings.getGlobalSettings();
    next();
  } catch (error) {
    console.error('[Compliance] ensureGlobalSettings error:', error);
    res.status(500).json({ message: 'Server error ensuring compliance settings.' });
  }
};

// ─── getComplianceSettings ────────────────────────────────────────────────────
// @route   GET /api/compliance/settings
// @access  Private
const getComplianceSettings = async (req, res) => {
  try {
    const { ComplianceSettings } = getModels(req.tenantDb);
    const settings = await ComplianceSettings.getGlobalSettings();
    res.status(200).json(settings);
  } catch (error) {
    console.error('[Compliance] getComplianceSettings error:', error);
    res.status(500).json({ message: 'Failed to fetch compliance settings.' });
  }
};

// ─── updateComplianceSettings ─────────────────────────────────────────────────
// @route   POST /api/compliance/settings
// @access  Private (admin only)
const updateComplianceSettings = async (req, res) => {
  const { dailyAttemptsLimit, weeklyAttemptsLimit, totalAttemptsLimit, enforceTcpa, enforceFdcpa, callingHours } = req.body;

  // Manual validation for callingHours time strings (HH:MM format)
  const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (callingHours) {
    if (callingHours.startTime && !timeRegex.test(callingHours.startTime)) {
      return res.status(400).json({ message: `Invalid startTime format "${callingHours.startTime}". Use HH:MM (e.g. 08:00).` });
    }
    if (callingHours.endTime && !timeRegex.test(callingHours.endTime)) {
      return res.status(400).json({ message: `Invalid endTime format "${callingHours.endTime}". Use HH:MM (e.g. 21:00).` });
    }
    if (callingHours.startTime && callingHours.endTime && callingHours.startTime >= callingHours.endTime) {
      return res.status(400).json({ message: 'Start time must be earlier than end time.' });
    }
  }

  try {
    const { ComplianceSettings } = getModels(req.tenantDb);

    // Build update object carefully — avoids runValidators issues with nested paths
    const updateObj = {};
    if (dailyAttemptsLimit  !== undefined) updateObj.dailyAttemptsLimit  = Number(dailyAttemptsLimit)  || 0;
    if (weeklyAttemptsLimit !== undefined) updateObj.weeklyAttemptsLimit = Number(weeklyAttemptsLimit) || 0;
    if (totalAttemptsLimit  !== undefined) updateObj.totalAttemptsLimit  = Number(totalAttemptsLimit)  || 0;
    if (enforceTcpa  !== undefined) updateObj.enforceTcpa  = Boolean(enforceTcpa);
    if (enforceFdcpa !== undefined) updateObj.enforceFdcpa = Boolean(enforceFdcpa);
    if (callingHours?.startTime) updateObj['callingHours.startTime'] = callingHours.startTime;
    if (callingHours?.endTime)   updateObj['callingHours.endTime']   = callingHours.endTime;

    const updated = await ComplianceSettings.findOneAndUpdate(
      {},
      { $set: updateObj },
      { new: true, upsert: true }  // no runValidators — we validated manually above
    );
    res.status(200).json(updated);
  } catch (error) {
    console.error('[Compliance] updateComplianceSettings error:', error);
    res.status(400).json({ message: 'Failed to update compliance settings.', error: error.message });
  }
};


// ─── getComplianceMetrics ─────────────────────────────────────────────────────
// @route   GET /api/compliance/metrics
// @access  Private
const getComplianceMetrics = async (req, res) => {
  try {
    const { role, _id: userId } = req.user || {};
    const {
      CallLog,
      Campaign,
      Agent,
      VoiceDialerLog,
      ComplianceViolation,
    } = getModels(req.tenantDb);

    // ── Role-based filters ───────────────────────────────────────────────────
    let callLogFilter           = {};
    let campaignFilter          = {};
    let agentFilter             = {};
    let complianceViolationFilter = {};
    let voiceDialerLogFilter    = {};

    if (role === 'agent' && userId) {
      const agentObjectId = userId;
      callLogFilter.agentId             = agentObjectId;
      campaignFilter.$or                = [{ assignedAgentId: agentObjectId }];
      agentFilter._id                   = agentObjectId;
      complianceViolationFilter.agentId = agentObjectId;
    } else if (role !== 'admin') {
      // Unknown role — return empty metrics
      return res.status(200).json({
        complianceScore: 100, activeCalls: 0, connectedAgents: 0, avgCallDuration: '0:00',
        failedCalls: 0, activeCampaigns: 0, totalCallsToday: 0, successRate: '0.0%',
        callsPerMinute: 0, totalCampaigns: 0, pausedCampaigns: 0, completedCampaigns: 0,
        totalViolations: 0, dncBlocked: 0, complianceBlocked: 0, totalAttempts: 0,
        tcpaViolations: 0, fdcpaViolations: 0, complianceRate: '100.0%',
      });
    }

    const now            = moment().tz('UTC');
    const startOfDay     = now.clone().startOf('day').toDate();
    const startOfMinute  = now.clone().subtract(1, 'minute').toDate();

    // ── Run all independent queries in parallel ──────────────────────────────
    const [
      totalCalls, totalViolations, totalCallsToday, activeCampaigns, activeCalls,
      connectedAgents, failedCallsToday, totalCampaigns, pausedCampaigns, completedCampaigns,
      dncBlockedCount, complianceBlockedCount, tcpaViolationsCount, fdcpaViolationsCount,
      callsInLastMinute, connectedCallsToday, answeredCompletedCallsToday,
    ] = await Promise.all([
      CallLog.countDocuments(callLogFilter),
      ComplianceViolation.countDocuments(complianceViolationFilter),
      CallLog.countDocuments({ ...callLogFilter, createdAt: { $gte: startOfDay } }),
      Campaign.countDocuments({ ...campaignFilter, status: 'running' }),
      CallLog.countDocuments({
        ...callLogFilter,
        status: { $in: ['initiated', 'dialing', 'ringing', 'in-progress'] },
        createdAt: { $gte: now.clone().subtract(10, 'minutes').toDate() },
      }),
      Agent.countDocuments({ ...agentFilter, status: 'online' }),
      CallLog.countDocuments({
        ...callLogFilter,
        createdAt: { $gte: startOfDay },
        status: { $in: ['failed', 'canceled', 'blocked', 'dnc-blocked', 'compliance-blocked'] },
      }),
      Campaign.countDocuments(campaignFilter),
      Campaign.countDocuments({ ...campaignFilter, status: 'paused' }),
      Campaign.countDocuments({ ...campaignFilter, status: 'completed' }),
      VoiceDialerLog.countDocuments({ ...voiceDialerLogFilter, status: 'dnc-blocked' }),
      VoiceDialerLog.countDocuments({ ...voiceDialerLogFilter, status: 'compliance-blocked' }),
      ComplianceViolation.countDocuments({ ...complianceViolationFilter, type: 'TCPA' }),
      ComplianceViolation.countDocuments({ ...complianceViolationFilter, type: 'FDCPA' }),
      CallLog.countDocuments({
        ...callLogFilter,
        createdAt: { $gte: startOfMinute },
        status: { $in: ['answered', 'completed', 'failed', 'no-answer', 'busy', 'canceled', 'blocked'] },
      }),
      CallLog.countDocuments({ ...callLogFilter, createdAt: { $gte: startOfDay }, status: { $in: ['answered', 'completed'] } }),
      CallLog.aggregate([
        { $match: { ...callLogFilter, createdAt: { $gte: startOfDay }, status: { $in: ['answered', 'completed'] }, callDuration: { $exists: true, $ne: null, $gt: 0 } } },
        { $group: { _id: null, totalDuration: { $sum: '$callDuration' }, count: { $sum: 1 } } },
      ]),
    ]);

    // ── Derived calculations ─────────────────────────────────────────────────
    const complianceScore = totalCalls > 0
      ? Math.max(0, ((totalCalls - totalViolations) / totalCalls) * 100)
      : 100;

    const avgCallDuration = (answeredCompletedCallsToday.length > 0 && answeredCompletedCallsToday[0].count > 0)
      ? (() => {
          const avg = answeredCompletedCallsToday[0].totalDuration / answeredCompletedCallsToday[0].count;
          return `${Math.floor(avg / 60)}:${Math.floor(avg % 60).toString().padStart(2, '0')}`;
        })()
      : '0:00';

    const successRate = totalCallsToday > 0
      ? `${((connectedCallsToday / totalCallsToday) * 100).toFixed(1)}%`
      : '0.0%';

    const overallComplianceRate = totalCalls > 0
      ? `${(((totalCalls - totalViolations) / totalCalls) * 100).toFixed(1)}%`
      : '100.0%';

    res.status(200).json({
      complianceScore:    parseFloat(complianceScore.toFixed(1)),
      totalCallsToday,   activeCampaigns,   activeCalls,   connectedAgents,
      failedCalls:       failedCallsToday,
      avgCallDuration,   callsPerMinute:    callsInLastMinute,
      successRate,       totalCampaigns,    pausedCampaigns,  completedCampaigns,
      totalViolations,   dncBlocked:        dncBlockedCount,
      complianceBlocked: complianceBlockedCount,
      totalAttempts:     totalCalls,
      tcpaViolations:    tcpaViolationsCount,
      fdcpaViolations:   fdcpaViolationsCount,
      complianceRate:    overallComplianceRate,
    });

  } catch (error) {
    console.error('[Compliance] getComplianceMetrics error:', error);
    res.status(500).json({ message: 'Server error fetching metrics.', error: error.message });
  }
};

// ─── getComplianceViolations ──────────────────────────────────────────────────
// @route   GET /api/compliance/violations
// @access  Private
const getComplianceViolations = async (req, res) => {
  try {
    const { role, _id: userId } = req.user || {};
    const { ComplianceViolation } = getModels(req.tenantDb);

    const page  = parseInt(req.query.page)  || 1;
    const limit = parseInt(req.query.limit) || 50;
    const skip  = (page - 1) * limit;

    let filter = {};
    if (role === 'agent' && userId) filter.agentId = userId;

    const [violations, totalViolations] = await Promise.all([
      ComplianceViolation.find(filter).sort({ timestamp: -1 }).skip(skip).limit(limit).lean(),
      ComplianceViolation.countDocuments(filter),
    ]);

    res.status(200).json({
      violations,
      totalViolations,
      totalPages:  Math.ceil(totalViolations / limit),
      currentPage: page,
    });
  } catch (error) {
    console.error('[Compliance] getComplianceViolations error:', error);
    res.status(500).json({ message: 'Failed to fetch compliance violations.' });
  }
};

// ─── logComplianceViolation ───────────────────────────────────────────────────
// @route   POST /api/compliance/violations
// @access  Private (called internally by dialer logic)
const logComplianceViolation = async (req, res) => {
  const { phoneNumber, type, reason, agentId, campaignId } = req.body;
  try {
    const { ComplianceViolation } = getModels(req.tenantDb);
    const violation = await ComplianceViolation.create({ phoneNumber, type, reason, agentId, campaignId });
    res.status(201).json(violation);
  } catch (error) {
    console.error('[Compliance] logComplianceViolation error:', error);
    res.status(400).json({ message: 'Failed to log compliance violation.', error: error.message });
  }
};

// ─── exportComplianceViolations ───────────────────────────────────────────────
// @route   GET /api/compliance/violations/export
// @access  Private (admin only)
const exportComplianceViolations = async (req, res) => {
  try {
    const { role, _id: userId } = req.user || {};
    const { ComplianceViolation } = getModels(req.tenantDb);

    let filter = {};
    if (role === 'agent' && userId) filter.agentId = userId;

    const violations = await ComplianceViolation.find(filter).sort({ timestamp: -1 });

    if (violations.length === 0) return res.status(204).send('No violations to export.');

    const esc = (field) => {
      if (field == null) return '';
      const s = String(field);
      return (s.includes(',') || s.includes('"') || s.includes('\n')) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    let csv = 'Timestamp,Phone Number,Type,Reason,Agent ID,Campaign ID\n';
    violations.forEach(v => {
      csv += [
        esc(new Date(v.timestamp).toLocaleString()),
        esc(v.phoneNumber), esc(v.type), esc(v.reason),
        esc(v.agentId), esc(v.campaignId),
      ].join(',') + '\n';
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="compliance_violations.csv"');
    res.status(200).send(csv);
  } catch (error) {
    console.error('[Compliance] exportComplianceViolations error:', error);
    res.status(500).json({ message: 'Error exporting compliance violations.', error: error.message });
  }
};

module.exports = {
  ensureGlobalSettings,
  getComplianceSettings,
  updateComplianceSettings,
  getComplianceMetrics,
  getComplianceViolations,
  logComplianceViolation,
  exportComplianceViolations,
};