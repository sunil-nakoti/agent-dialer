// server/models/Campaign.js
const mongoose = require('mongoose');

const CampaignSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Campaign name is required'],
    trim: true,
    unique: true,
  },
  contactGroup: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ContactGroup',
    required: [true, 'Contact group is required'],
  },
  // callerId: {
  //   type: String,
  //   required: [true, 'Caller ID is required'],
  //   trim: true,
  //   match: [/^\+[1-9]\d{1,14}$/, 'Please enter a valid E.164 phone number format (e.g., +12345678900)'],
  // },
   // CHANGED: From single callerId to an array of callerIds
  callerIds: {
    type: [String], // Array of strings
    required: [true, 'At least one Caller ID is required'],
    validate: {
      validator: function(v) {
        return Array.isArray(v) && v.length > 0 && v.every(id => /^\+[1-9]\d{1,14}$/.test(id));
      },
      message: props => `${props.value} contains invalid or empty Caller IDs. Please ensure all are valid E.164 phone numbers (e.g., +12345678900).`,
    },
  },
  assignedAgentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Agent',
    default: null,
  },
  callsPerMinute: {
    type: Number,
    required: [true, 'Calls per minute is required'],
    min: 1,
    max: 60,
  },
  status: {
    type: String,
    enum: ['queued', 'running', 'paused', 'completed', 'failed','pending'],
    default: 'queued',
  },
  // --- IVR Configuration ---
  voicemailUrl: {
    type: String,
    default: null,
    trim: true,
  },
  pressOneForwardTo: {
    type: String,
    default: null,
    trim: true,
    match: [/^\+[1-9]\d{1,14}$/, 'pressOneForwardTo must be a valid E.164 phone number (e.g. +12345678900)'],
  },
  // Label spoken by IVR TTS: "Press 1 to reach <pressOneLabel>"
  // Twilio TTS max recommended: ~100 chars. Keep it short and natural.
  pressOneLabel: {
    type: String,
    default: 'our agent',
    trim: true,
    maxlength: [100, 'pressOneLabel must be 100 characters or fewer'],
  },
  pressTwoForwardTo: {
    type: String,
    default: null,
    trim: true,
    match: [/^\+[1-9]\d{1,14}$/, 'pressTwoForwardTo must be a valid E.164 phone number (e.g. +12345678900)'],
  },
  totalContactsInGroup: {
    type: Number,
    default: 0,
  },
  contactsQueued: {
    type: Number,
    default: 0,
  },
  contactsCalled: {
    type: Number,
    default: 0,
  },
  contactsAnswered: {
    type: Number,
    default: 0,
  },
  contactsCompleted: {
    type: Number,
    default: 0,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
  // [Hydrogen 4] Dialing prefix ('auto' = Contact.countryCode / fallback +1, or explicit '+1', '+91', etc.)
  defaultCountryCode: {
    type: String,
    trim: true,
    default: 'auto',
  },
});

CampaignSchema.pre('save', function (next) {
  this.updatedAt = Date.now();
  next();
});

module.exports = mongoose.model('Campaign', CampaignSchema);