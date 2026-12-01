// server/models/InboundCallLog.js
const mongoose = require('mongoose');

const InboundCallLogSchema = new mongoose.Schema({
  from: {
    type: String,
    required: true,
    trim: true,
  },
  to: {
    // The Twilio number that received the call
    type: String,
    required: true,
    trim: true,
  },
  forwardedTo: {
    // The real phone number we forwarded the call to
    type: String,
    trim: true,
    default: null,
  },
  callSid: {
    type: String,
    unique: true,
    sparse: true,
  },
  status: {
    type: String,
    enum: ['forwarded', 'no-setting', 'inactive', 'failed', 'completed', 'no-answer', 'busy', 'canceled'],
    default: 'forwarded',
  },
  duration: {
    type: Number,
    default: 0,
  },
  // Source type: which number pool received the call
  numberType: {
    type: String,
    enum: ['twilio', 'bulkvs', 'unknown'],
    default: 'unknown',
  },
}, { timestamps: true });

InboundCallLogSchema.index({ createdAt: -1 });
InboundCallLogSchema.index({ to: 1 });

module.exports = mongoose.model('InboundCallLog', InboundCallLogSchema);
