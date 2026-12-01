// server/models/CallLog.js
const mongoose = require('mongoose');

const CallLogSchema = new mongoose.Schema({
  campaignId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Campaign',
    required: true,
    index: true,
  },
  contactId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Contact',
    required: true,
    index: true,
  },
  phoneNumber: {
    type: String,
    required: true,
    trim: true,
    match: [/^\+[1-9]\d{1,14}$/, 'Please enter a valid E.164 phone number format (e.g., +12345678900)'],
  },
  agentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Agent',
    default: null,
  },
  callSid: {
    type: String,
    unique: true,
    sparse: true,
  },
  status: {
    type: String,
    enum: ['initiated', 'dialing', 'answered', 'no-answer', 'busy', 'failed', 'completed', 'dnc-blocked', 'compliance-blocked'],
    default: 'initiated',
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  // --- New Fields Below ---
  to: { // The recipient's phone number (customer)
    type: String,
    trim: true,
  },
  from: { // The caller's phone number (your Twilio number)
    type: String,
    trim: true,
  },
  callDuration: { // Duration in seconds, provided by Twilio
    type: Number,
    default: 0,
  },
  callRecordingUrl: { // URL to the call recording, if enabled
    type: String,
    default: null,
  },
  callCost: { // Cost of the call, provided by Twilio
    type: Number,
    default: 0,
  },
  callType: { // 'outbound' for calls initiated by your dialer, 'inbound' for incoming calls
    type: String,
    enum: ['outbound', 'inbound'],
    default: 'outbound', // Most calls from this dialer will be outbound
  },
  twilioCallDetails: { // Store the raw Twilio webhook body for comprehensive debugging/auditing
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  // --- New Fields End ---
});

// ============================================================
// 📚 LEARNING: Why These Indexes Matter for the Dashboard
// ============================================================
//
// The Dashboard and Compliance controllers run many queries that
// filter by status + createdAt (e.g. "failed calls today", "active calls").
//
// INDEX 1: (status, createdAt) — CRITICAL for dashboard aggregations
// ──────────────────────────────────────────────────────────────────
// These queries all use this index:
//   CallLog.countDocuments({ status: {$in: [...]}, createdAt: {$gte: startOfDay} })
//   CallLog.aggregate([{ $match: { status: 'completed', createdAt: ... } }])
// Without it: full scan of ALL call logs on every dashboard page load.
// With it:    MongoDB jumps directly to matching rows — near-instant.
CallLogSchema.index({ status: 1, createdAt: -1 });

// INDEX 2: (agentId, createdAt) — for agent-filtered views
// ─────────────────────────────────────────────────────────
// Agent role users see only THEIR call logs, filtered by agentId.
// The existing { contactId: 1, createdAt: 1 } index doesn't help agentId queries.
CallLogSchema.index({ agentId: 1, createdAt: -1 });

// INDEX 3: (campaignId, createdAt) — for campaign log reports
// ────────────────────────────────────────────────────────────
// The VoiceDialerLogReport page queries logs by campaignId + sorted by createdAt.
// This covers that query efficiently.
CallLogSchema.index({ campaignId: 1, createdAt: -1 });

module.exports = mongoose.model('CallLog', CallLogSchema);
