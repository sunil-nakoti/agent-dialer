const express = require('express');
const {
  searchAvailableNumbers,
  purchaseNumbers,
  getPurchasedNumbers,
  syncPurchasedNumbers,
  assignNumberToAgent,
  configureCallForwarding,
  getTwiml,
  voicemailFallback,
  recordVoicemailCallback,
  exportPurchasedNumbers,
  configureSmsWebhooks,
  seedSettingsFromEnv,
} = require('../controllers/twilioController');
const { protect }          = require('../middleware/authMiddleware');
const { tenantMiddleware } = require('../middleware/tenantMiddleware');

const router = express.Router();

// ── Protected management routes — admin only ──────────────────────────────
router.get('/search',      protect, tenantMiddleware, searchAvailableNumbers);
router.post('/buy',        protect, tenantMiddleware, purchaseNumbers);
router.get('/purchased',   protect, tenantMiddleware, getPurchasedNumbers);
router.get('/numbers',     protect, tenantMiddleware, getPurchasedNumbers);
router.post('/sync',       protect, tenantMiddleware, syncPurchasedNumbers);
router.post('/seed-settings', protect, tenantMiddleware, seedSettingsFromEnv);
router.put('/:id/assign',  protect, tenantMiddleware, assignNumberToAgent);
router.put('/:id/forward', protect, tenantMiddleware, configureCallForwarding);
router.get('/export',                  protect, tenantMiddleware, exportPurchasedNumbers);
router.post('/configure-sms-webhooks', protect, tenantMiddleware, configureSmsWebhooks);

// ── Public Twilio webhook routes — resolved via ?tenantId= query param ─────
// Twilio cannot send a JWT; the tenantId is embedded in these URLs at purchase time.
router.post('/twiml/:id',              getTwiml);
router.get('/voicemail-fallback/:id',  voicemailFallback);
router.post('/record-voicemail-callback', recordVoicemailCallback);

module.exports = router;