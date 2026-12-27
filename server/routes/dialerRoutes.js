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
  plivoAiTurn,
  plivoVoicemailXml,
  getVoiceDialerLogsForCampaign,
  getNumberUsage,
  amdCallback,
  manualCall,
  // [Hydrogen 4] Browser WebRTC & Bridge endpoints for direct talk in Manual Dialer
  getManualVoiceToken,
  manualBrowserTwiml,
  manualBridgeTwiml,
  manualDialComplete,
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
// [Hydrogen 4] Browser WebRTC token + signed webhooks
router.get('/voice-token',          protect, tenantMiddleware, getManualVoiceToken);
router.post('/manual-browser-twiml', manualBrowserTwiml);
router.get('/manual-bridge-twiml',   manualBridgeTwiml);
router.post('/manual-bridge-twiml',  manualBridgeTwiml);
router.post('/manual-dial-complete', manualDialComplete);

// ── Public Twilio webhook routes — resolved via ?tenantId= query param ─────
// Twilio cannot send a JWT. tenantId is embedded in callback URLs at campaign creation.
router.route('/outbound-ivr').get(outboundIvr).post(outboundIvr);
router.route('/process-outbound-ivr').get(processOutboundIvr).post(processOutboundIvr);
router.route('/plivo-ai-turn').get(plivoAiTurn).post(plivoAiTurn);
router.route('/plivo-voicemail-xml').get(plivoVoicemailXml).post(plivoVoicemailXml);
router.post('/twilio-status-callback',    twilioStatusCallback);
router.post('/recording-status-callback', recordingStatusCallback);
// AMD async callback — Twilio posts here when answering machine is detected
router.post('/amd-callback', amdCallback);

module.exports = router;