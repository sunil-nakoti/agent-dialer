// server/controllers/followUpController.js
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  FOLLOW-UP CONTROLLER  (Multi-Tenant)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
'use strict';

const { getModels } = require('../models/tenantModels');

// ─── scheduleFollowUp ─────────────────────────────────────────────────────────
// @route   POST /api/followups
// @access  Private (agent or admin)
// Body: { contactId, phoneNumber, scheduledAt, notes?, campaignId?, callSid? }
exports.scheduleFollowUp = async (req, res) => {
  const { contactId, phoneNumber, scheduledAt, notes, campaignId, callSid } = req.body;

  if (!contactId || !phoneNumber || !scheduledAt) {
    return res.status(400).json({ message: 'contactId, phoneNumber, and scheduledAt are required.' });
  }

  const scheduledDate = new Date(scheduledAt);
  if (isNaN(scheduledDate.getTime()) || scheduledDate <= new Date()) {
    return res.status(400).json({ message: 'scheduledAt must be a valid future date.' });
  }

  try {
    const { FollowUp } = getModels(req.tenantDb);

    // Check if there's already a scheduled follow-up for this number (avoid double booking)
    const existing = await FollowUp.findOne({ phoneNumber, status: 'scheduled' });
    if (existing) {
      return res.status(409).json({
        message: `A follow-up for ${phoneNumber} is already scheduled at ${new Date(existing.scheduledAt).toLocaleString()}.`,
        followUp: existing,
      });
    }

    const followUp = await FollowUp.create({
      contactId,
      phoneNumber,
      agentId:    req.user?._id || null,
      campaignId: campaignId || null,
      callSid:    callSid || null,
      scheduledAt: scheduledDate,
      notes:       notes || '',
    });

    res.status(201).json({ message: 'Follow-up scheduled.', followUp });
  } catch (err) {
    console.error('[FollowUp] scheduleFollowUp error:', err.message);
    res.status(500).json({ message: 'Server error.', error: err.message });
  }
};

// ─── listFollowUps ────────────────────────────────────────────────────────────
// @route   GET /api/followups
// @access  Private
// Query: ?status=scheduled|missed|success|failed|dnc  ?agentId=  ?page=  ?limit=
exports.listFollowUps = async (req, res) => {
  const { status, agentId, page = 1, limit = 30 } = req.query;
  const skip = (parseInt(page, 10) - 1) * parseInt(limit, 10);

  try {
    const { FollowUp } = getModels(req.tenantDb);

    const filter = {};
    if (status) filter.status = status;
    // Agents can only see their own; admins see all
    if (req.user?.role === 'agent') {
      filter.agentId = req.user._id;
    } else if (agentId) {
      filter.agentId = agentId;
    }

    const [followUps, total] = await Promise.all([
      FollowUp.find(filter)
        .sort({ scheduledAt: 1 })
        .skip(skip)
        .limit(parseInt(limit, 10))
        .populate('contactId', 'firstName lastName email phone')
        .populate('agentId', 'firstName lastName email')
        .lean(),
      FollowUp.countDocuments(filter),
    ]);

    res.status(200).json({ total, page: parseInt(page, 10), followUps });
  } catch (err) {
    console.error('[FollowUp] listFollowUps error:', err.message);
    res.status(500).json({ message: 'Server error.', error: err.message });
  }
};

// ─── listMissed ───────────────────────────────────────────────────────────────
// @route   GET /api/followups/missed
// @access  Private (admin sees all, agent sees own)
exports.listMissed = async (req, res) => {
  try {
    const { FollowUp } = getModels(req.tenantDb);
    const filter = { status: 'missed' };
    if (req.user?.role === 'agent') filter.agentId = req.user._id;

    const missed = await FollowUp.find(filter)
      .sort({ scheduledAt: -1 })
      .limit(100)
      .populate('contactId', 'firstName lastName phone')
      .populate('agentId', 'firstName lastName')
      .lean();

    res.status(200).json({ total: missed.length, followUps: missed });
  } catch (err) {
    console.error('[FollowUp] listMissed error:', err.message);
    res.status(500).json({ message: 'Server error.', error: err.message });
  }
};

// ─── updateFollowUp ───────────────────────────────────────────────────────────
// @route   PATCH /api/followups/:id
// @access  Private (agent owning it, or admin)
// Body: { status, notes?, dontContact? }
// When status='failed' && dontContact=true → auto-adds to DNC list
exports.updateFollowUp = async (req, res) => {
  const { id } = req.params;
  const { status, notes, dontContact } = req.body;

  const allowedStatuses = ['scheduled', 'missed', 'success', 'failed', 'dnc'];
  if (status && !allowedStatuses.includes(status)) {
    return res.status(400).json({ message: `Invalid status. Must be one of: ${allowedStatuses.join(', ')}.` });
  }

  try {
    const { FollowUp, DNCContact, Contact } = getModels(req.tenantDb);

    const followUp = await FollowUp.findById(id);
    if (!followUp) return res.status(404).json({ message: 'Follow-up not found.' });

    // Agents can only update their own
    if (req.user?.role === 'agent' && String(followUp.agentId) !== String(req.user._id)) {
      return res.status(403).json({ message: 'You can only update your own follow-ups.' });
    }

    if (status) followUp.status = status;
    if (notes !== undefined) followUp.notes = notes;
    if (dontContact !== undefined) followUp.dontContact = dontContact;

    await followUp.save();

    // Auto-DNC if failed + dontContact
    if (followUp.status === 'failed' && followUp.dontContact) {
      const existingDnc = await DNCContact.findOne({ phone: followUp.phoneNumber });
      if (!existingDnc) {
        await DNCContact.create({
          phone:  followUp.phoneNumber,
          reason: 'Agent marked: do not contact after follow-up',
          source: 'manual',
        });
        // Also flag the contact document
        await Contact.findByIdAndUpdate(followUp.contactId, { isDNC: true });
        console.log(`[FollowUp] Auto-DNC added for ${followUp.phoneNumber}`);
      }
    }

    res.status(200).json({ message: 'Follow-up updated.', followUp });
  } catch (err) {
    console.error('[FollowUp] updateFollowUp error:', err.message);
    res.status(500).json({ message: 'Server error.', error: err.message });
  }
};

// ─── markMissedFollowUps ─────────────────────────────────────────────────────
// Called on a cron interval from app.js — marks overdue follow-ups as missed.
exports.markMissedFollowUps = async (tenantDb) => {
  try {
    const { FollowUp } = getModels(tenantDb);
    const result = await FollowUp.updateMany(
      { status: 'scheduled', scheduledAt: { $lt: new Date() } },
      { $set: { status: 'missed' } }
    );
    if (result.modifiedCount > 0) {
      console.log(`[FollowUp] Marked ${result.modifiedCount} follow-up(s) as missed.`);
    }
  } catch (err) {
    console.error('[FollowUp] markMissedFollowUps error:', err.message);
  }
};
