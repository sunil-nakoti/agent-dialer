// server/routes/inboundRoutes.js
const express = require('express');
const router  = express.Router();
const { protect }          = require('../middleware/authMiddleware');
const { tenantMiddleware } = require('../middleware/tenantMiddleware');
const {
  handleInboundCall,
  inboundStatusCallback,
  getInboundSettings,
  saveInboundSetting,
  deleteInboundSetting,
  getInboundCallLogs,
} = require('../controllers/inboundController');

// ── Public Twilio webhooks ────────────────────────────────────────────
// Twilio cannot send a JWT. Tenant resolved via ?tenantId= in the URL
// (embedded by saveInboundSetting when the setting is created or updated).
router.post('/handle',          handleInboundCall);
router.post('/status-callback', inboundStatusCallback);

// ── Protected management routes ───────────────────────────────────────
router.get('/settings',         protect, tenantMiddleware, getInboundSettings);
router.post('/settings',        protect, tenantMiddleware, saveInboundSetting);
router.delete('/settings/:id',  protect, tenantMiddleware, deleteInboundSetting);
router.get('/logs',             protect, tenantMiddleware, getInboundCallLogs);

module.exports = router;
