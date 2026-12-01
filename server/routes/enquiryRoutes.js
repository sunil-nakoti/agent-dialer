// routes/enquiryRoutes.js
// ─────────────────────────────────────────────────────────────────────────────
//  Public route — no auth required.
//  POST /api/enquiry — saves a landing page lead to the DB.
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const express  = require('express');
const Enquiry  = require('../models/Enquiry');

const router = express.Router();

/**
 * POST /api/enquiry
 * Body: { name, email, phone?, company?, message? }
 */
router.post('/', async (req, res) => {
    try {
        const { name, email, phone = '', company = '', message = '' } = req.body;

        if (!name || !name.trim()) {
            return res.status(400).json({ message: 'Name is required.' });
        }
        if (!email || !email.trim()) {
            return res.status(400).json({ message: 'Email is required.' });
        }

        const enquiry = await Enquiry.create({
            name:    name.trim(),
            email:   email.trim().toLowerCase(),
            phone:   phone.trim(),
            company: company.trim(),
            message: message.trim(),
            ip:      req.ip || null,
        });

        res.status(201).json({ message: 'Enquiry received. We will be in touch shortly!', id: enquiry._id });
    } catch (err) {
        console.error('[Enquiry] POST error:', err.message);
        res.status(500).json({ message: 'Failed to save enquiry. Please try again.' });
    }
});

module.exports = router;
