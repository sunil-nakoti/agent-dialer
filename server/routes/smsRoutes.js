// server/routes/smsRoutes.js
'use strict';

const express = require('express');
const router  = express.Router();

const { protect }           = require('../middleware/authMiddleware');
const { tenantMiddleware }   = require('../middleware/tenantMiddleware');
const ctrl                   = require('../controllers/smsController');

// ── Protected routes (tenant-scoped) ─────────────────────────────────────────
router.use(protect, tenantMiddleware);

router.get('/inbox',              ctrl.getInbox);
router.post('/reply',             ctrl.sendReply);
router.post('/ai-suggest',        ctrl.suggestAiReply);
router.get('/ai-config',          ctrl.getAiSmsConfig);
router.post('/ai-config',         ctrl.saveAiSmsConfig);
router.patch('/:id/read',         ctrl.markRead);
router.patch('/thread-read',      ctrl.markThreadRead);

// ── Public Twilio webhook (no auth — Twilio posts here) ───────────────────────
// Note: must be registered BEFORE the protect middleware above
// We export this separately so app.js can mount it without auth
module.exports = router;
module.exports.webhookHandler = ctrl.receiveSmsWebhook;
