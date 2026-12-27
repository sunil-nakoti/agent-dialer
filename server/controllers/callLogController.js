// server/controllers/callLogController.js
//
// Call log queries are fully tenant-scoped via req.tenantDb.
// Role-based logic is preserved: admin sees all, agent sees only their own logs.

'use strict';

const mongoose  = require('mongoose');
const axios     = require('axios');
const { getModels } = require('../models/tenantModels');
const { getTwilioSettings } = require('../utils/twilioService');
const { getTelnyxSettings } = require('../utils/telnyxService');
const { getPlivoSettings, buildPlivoAuthHeader } = require('../utils/plivoService');

const ALLOWED_RECORDING_HOSTS = /^(?:api\.twilio\.com|media\.twiliocdn\.com|[a-z0-9-]+\.twiliocdn\.com|api\.telnyx\.com|media\.plivo\.com|[a-z0-9-]+\.plivo\.com|s3\.amazonaws\.com)$/i;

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

// ─── streamRecording ──────────────────────────────────────────────────────────
// @route   GET /api/call-logs/:id/recording
// @access  Private (proxies Twilio/Telnyx media with tenant Basic/Bearer Auth so browser never hits Twilio 20003)
exports.streamRecording = async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ message: 'Authentication required.' });
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid call log ID.' });
    }

    const { CallLog } = getModels(req.tenantDb);
    const filter = { _id: id };
    if (req.user.role === 'agent') {
      filter.agentId = req.user._id;
    }

    const log = await CallLog.findOne(filter).lean();
    if (!log || !log.callRecordingUrl) {
      return res.status(404).json({ message: 'Recording not found.' });
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(log.callRecordingUrl);
    } catch {
      return res.status(400).json({ message: 'Invalid recording URL.' });
    }
    if (parsedUrl.protocol !== 'https:' || !ALLOWED_RECORDING_HOSTS.test(parsedUrl.hostname)) {
      return res.status(403).json({ message: 'Recording host is not permitted.' });
    }

    const headers = {};
    if (parsedUrl.hostname.endsWith('twilio.com') || parsedUrl.hostname.endsWith('twiliocdn.com')) {
      const { accountSID, authToken } = await getTwilioSettings(req.tenantDb);
      if (!accountSID || !authToken) {
        return res.status(400).json({ message: 'Twilio credentials required to stream recording.' });
      }
      if (parsedUrl.hostname === 'api.twilio.com') {
        headers.Authorization = `Basic ${Buffer.from(`${accountSID}:${authToken}`).toString('base64')}`;
      }
    } else if (parsedUrl.hostname.endsWith('telnyx.com')) {
      const telnyxCfg = await getTelnyxSettings(req.tenantDb);
      if (telnyxCfg?.apiKey) {
        headers.Authorization = `Bearer ${telnyxCfg.apiKey}`;
      }
    } else if (parsedUrl.hostname.endsWith('plivo.com')) {
      const plivoCfg = await getPlivoSettings(req.tenantDb);
      if (plivoCfg?.authId && plivoCfg?.authToken) {
        headers.Authorization = buildPlivoAuthHeader(plivoCfg.authId, plivoCfg.authToken);
      }
    }

    const upstream = await axios.get(parsedUrl.toString(), {
      headers,
      responseType: 'stream',
      timeout: 20000,
    });

    res.setHeader('Content-Type', upstream.headers['content-type'] || 'audio/mpeg');
    res.setHeader('Content-Disposition', `inline; filename="recording-${id}.mp3"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    upstream.data.pipe(res);
  } catch (error) {
    console.error('[CallLog] streamRecording error:', error.response?.status || error.message);
    if (!res.headersSent) {
      res.status(error.response?.status === 404 ? 404 : 502).json({
        message: 'Unable to fetch recording from provider.',
        error: error.message,
      });
    }
  }
};