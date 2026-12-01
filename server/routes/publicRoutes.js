// routes/publicRoutes.js
// ─────────────────────────────────────────────────────────────────────────────
//  Fully public routes — no auth needed.
//  Used by the landing page to load dynamic plan data.
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const express    = require('express');
const PlanConfig = require('../models/PlanConfig');

const router = express.Router();

/**
 * GET /api/plans
 * Returns all 3 plan configs for the public landing page.
 */
router.get('/', async (req, res) => {
    try {
        const plans = await PlanConfig.find({}).sort({ price: 1 }).lean();
        res.json({ plans });
    } catch (err) {
        console.error('[PublicRoutes] GET /api/plans error:', err.message);
        res.status(500).json({ message: 'Failed to load plans.' });
    }
});

module.exports = router;
