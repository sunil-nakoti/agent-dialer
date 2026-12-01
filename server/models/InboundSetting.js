// server/models/InboundSetting.js
const mongoose = require('mongoose');

const InboundSettingSchema = new mongoose.Schema({
  twilioNumber: {
    type: String,
    required: [true, 'Twilio number is required'],
    unique: true,
    trim: true,
    match: [/^\+[1-9]\d{1,14}$/, 'Must be valid E.164 format (e.g. +12345678900)'],
  },
  forwardTo: {
    type: String,
    required: [true, 'Forward-to number is required'],
    trim: true,
    match: [/^\+[1-9]\d{1,14}$/, 'Must be valid E.164 format (e.g. +12345678900)'],
  },
  isActive: {
    type: Boolean,
    default: true,
  },
  label: {
    type: String,
    trim: true,
    default: '',
  },
}, { timestamps: true });


module.exports = mongoose.model('InboundSetting', InboundSettingSchema);
