// server/controllers/callLogController.js
//
// Call log queries are fully tenant-scoped via req.tenantDb.
// Role-based logic is preserved: admin sees all, agent sees only their own logs.

'use strict';

const mongoose  = require('mongoose');
const { getModels } = require('../models/tenantModels');

const formatDuration = (seconds) => {
  const n = parseInt(seconds, 10);
  if (isNaN(n) || n < 0) return '0:00';
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
};

// ─── getCallLogs ──────────────────────────────────────────────────────────────
// @route   GET /api/call-logs
// @access  Private (admin sees all, agent sees own logs)
exports.getCallLogs = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required.' });
    }

    const { CallLog } = getModels(req.tenantDb);
    const { _id: authenticatedUserId, role } = req.user;

    const pageSize = parseInt(req.query.pageSize) || 10;
    const page     = parseInt(req.query.page) || 1;
    const searchQuery = req.query.searchQuery || '';
    const skip = (page - 1) * pageSize;

    // ── Role-based base filter ───────────────────────────────────────────────
    let baseQuery = {};

    if (role === 'admin') {
      // Admin sees every call log in their tenant DB — no filter needed
    } else if (role === 'agent') {
      if (!authenticatedUserId || !mongoose.Types.ObjectId.isValid(authenticatedUserId)) {
        return res.status(403).json({ message: 'Invalid agent ID in authentication token.' });
      }
      // Agents see only logs where they were the assigned agent
      baseQuery.agentId = new mongoose.Types.ObjectId(authenticatedUserId);
    } else {
      return res.status(403).json({ message: 'Access denied: Invalid user role.' });
    }

    // ── Search filter (combined with role filter) ────────────────────────────
    let finalQuery = { ...baseQuery };

    if (searchQuery) {
      const searchConditions = {
        $or: [
          { to:       { $regex: searchQuery, $options: 'i' } },
          { from:     { $regex: searchQuery, $options: 'i' } },
          { status:   { $regex: searchQuery, $options: 'i' } },
          { callType: { $regex: searchQuery, $options: 'i' } },
        ],
      };
      finalQuery = Object.keys(baseQuery).length > 0
        ? { $and: [baseQuery, searchConditions] }
        : searchConditions;
    }

    // ── Execute ──────────────────────────────────────────────────────────────
    const [totalEntries, callLogs] = await Promise.all([
      CallLog.countDocuments(finalQuery),
      CallLog.find(finalQuery)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(pageSize)
        .lean(),
    ]);

    const formattedCallLogs = callLogs.map(log => ({
      _id:          log._id,
      time:         log.createdAt ? new Date(log.createdAt).toISOString() : null,
      to:           log.to,
      from:         log.from,
      type:         log.callType,
      duration:     formatDuration(log.callDuration),
      recordingUrl: log.callRecordingUrl,
      cost: (log.callCost !== undefined && log.callCost !== null)
        ? `$${Number(log.callCost).toFixed(4)}`
        : '$0.0000',
      status: log.status,
    }));

    res.status(200).json({
      message:      'Call logs retrieved successfully.',
      callLogs:     formattedCallLogs,
      totalEntries,
      totalPages:   Math.ceil(totalEntries / pageSize),
      currentPage:  page,
    });
  } catch (error) {
    console.error('[CallLog] getCallLogs error:', error);
    res.status(500).json({ message: 'Server error while fetching call logs.', error: error.message });
  }
};