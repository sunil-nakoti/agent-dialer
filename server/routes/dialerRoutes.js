const express = require('express');
const router  = express.Router();
const { protect }          = require('../middleware/authMiddleware');
const { tenantMiddleware } = require('../middleware/tenantMiddleware');
const {
  createCampaign,
  getCampaigns,
  updateCampaignStatus,
  deleteCampaign,
  twilioStatusCallback,
  recordingStatusCallback,
  outboundIvr,
  processOutboundIvr,
  getVoiceDialerLogsForCampaign,
  getNumberUsage,
  amdCallback,
  manualCall,
} = require('../controllers/dialerController');

// ── Protected campaign management routes ──────────────────────────────
router.get('/campaigns',            protect, tenantMiddleware, getCampaigns);
router.post('/campaigns',           protect, tenantMiddleware, createCampaign);
router.put('/campaigns/:id/status', protect, tenantMiddleware, updateCampaignStatus);
router.delete('/campaigns/:id',     protect, tenantMiddleware, deleteCampaign);
router.get('/campaigns/:campaignId/logs', protect, tenantMiddleware, getVoiceDialerLogsForCampaign);
router.get('/number-usage',              protect, tenantMiddleware, getNumberUsage);

// ── Manual dialer — ad-hoc call from UI ──────────────────────────────
router.post('/manual-call', protect, tenantMiddleware, manualCall);

// ── Public Twilio webhook routes — resolved via ?tenantId= query param ─────
// Twilio cannot send a JWT. tenantId is embedded in callback URLs at campaign creation.
router.get('/outbound-ivr',               outboundIvr);
router.post('/process-outbound-ivr',      processOutboundIvr);
router.post('/twilio-status-callback',    twilioStatusCallback);
router.post('/recording-status-callback', recordingStatusCallback);
// AMD async callback — Twilio posts here when answering machine is detected
router.post('/amd-callback', amdCallback);

module.exports = router;