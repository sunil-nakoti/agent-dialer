// server/models/VoiceDialerLog.js
const mongoose = require('mongoose');

const VoiceDialerLogSchema = new mongoose.Schema({
  campaignId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Campaign',
    required: true,
  },
  contactId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Contact',
    required: true,
  },
  phoneNumber: {
    type: String,
    required: true,
    match: [/^\+[1-9]\d{1,14}$/, 'Please enter a valid E.164 phone number format (e.g., +12345678900)'],
  },
  callerId: {
    type: String,
    required: true,
    match: [/^\+[1-9]\d{1,14}$/, 'Please enter a valid E.164 phone number format (e.g., +12345678900)'],
  },
  status: {
    type: String,
    enum: [
      'queued', 'dialing', 'answered', 'completed',
      'failed', 'no-answer', 'busy', 'canceled',
      'dnc-blocked', 'compliance-blocked',
      'voicemail-left',    // AMD detected machine + voicemail MP3 was played
      'voicemail-no-msg',  // AMD detected machine but no voicemail URL configured
    ],
    default: 'queued',
  },
  callSid: {
    type: String,
  },
  callDuration: {
    type: Number,
  },
  attemptCount: {
    type: Number,
    default: 0,
  },
  lastAttemptAt: {
    type: Date,
  },
  twilioCallDetails: {
    type: Object,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

VoiceDialerLogSchema.pre('save', function (next) {
  this.updatedAt = Date.now();
  next();
});

// ============================================================
// 📚 LEARNING: Why These Indexes Transform Performance
// ============================================================

// INDEX 1: (campaignId + status) — MOST IMPORTANT for the dialer worker
// ─────────────────────────────────────────────────────────────────────
// The dialer worker runs every few seconds and queries:
//   VoiceDialerLog.find({ campaignId: X, status: 'queued' })
//
// WITHOUT this index: MongoDB scans ALL logs (potentially millions) on every tick
// WITH this index:    MongoDB jumps straight to the matching subset — near-instant
//
// This is a "compound index" covering TWO fields together.
// MongoDB can use it for queries on campaignId alone OR campaignId+status.
VoiceDialerLogSchema.index({ campaignId: 1, status: 1 });

// INDEX 2: (campaignId + contactId + phoneNumber) — UNIQUE compound index
// ────────────────────────────────────────────────────────────────────────
// 📚 KEY CONCEPT: This index REPLACES the in-memory JavaScript Set dedup check.
//
// OLD approach (bad for large datasets):
//   const existingLogs = await VoiceDialerLog.find({ campaignId });  // loads millions into RAM
//   const existingLogSet = new Set(existingLogs.map(log => `${log.contactId}_${log.phoneNumber}`));
//   if (existingLogSet.has(logKey)) continue;  // JS-side check
//   → For 1M contacts: 3M strings in Node.js RAM → crashes or slowdowns
//
// NEW approach (memory-efficient):
//   We let MongoDB do the dedup via this unique index.
//   When insertMany tries to insert a duplicate entry, MongoDB silently rejects it.
//   We use { ordered: false } so one rejection doesn't block the rest of the batch.
//   Node.js RAM usage stays near zero regardless of how large the group is.
VoiceDialerLogSchema.index({ campaignId: 1, contactId: 1, phoneNumber: 1 }, { unique: true });

// INDEX 3: phoneNumber — for DNC checks
// ──────────────────────────────────────
// The DNCContact lookup during queuing checks phone numbers.
// This index makes those lookups near-instant instead of full-scan.
VoiceDialerLogSchema.index({ phoneNumber: 1 });

// INDEX 4: callSid — for Twilio webhook lookups
// ──────────────────────────────────────────────
// When Twilio calls back with a status update, the IVR handler does:
//   CallLog.findOne({ callSid: callSid })
// sparse: true means docs without a callSid are skipped — saves index space
// (callSid is only set AFTER a call is initiated, not at queue time)
VoiceDialerLogSchema.index({ callSid: 1 }, { sparse: true });

module.exports = mongoose.model('VoiceDialerLog', VoiceDialerLogSchema);
