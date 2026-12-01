// models/Enquiry.js
// ─────────────────────────────────────────────────────────────────────────────
//  Root DB — stores landing page enquiry / lead capture submissions.
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const mongoose = require('mongoose');

const enquirySchema = new mongoose.Schema({
    name:    { type: String, required: true, trim: true },
    email:   { type: String, required: true, trim: true, lowercase: true },
    phone:   { type: String, trim: true, default: '' },
    company: { type: String, trim: true, default: '' },
    message: { type: String, trim: true, default: '' },

    // Super admin workflow status
    status: {
        type: String,
        enum: ['new', 'contacted', 'converted', 'closed'],
        default: 'new',
    },

    // Optional: IP for spam detection (non-personal use)
    ip: { type: String, default: null },
}, { timestamps: true });

const Enquiry = mongoose.model('Enquiry', enquirySchema);
module.exports = Enquiry;
