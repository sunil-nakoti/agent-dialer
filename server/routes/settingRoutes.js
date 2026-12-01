// server/routes/settingRoutes.js
const express = require('express');
const { getSettings, saveSettings, verifyCredentials } = require('../controllers/settingController');
const { protect } = require('../middleware/authMiddleware');
const { tenantMiddleware } = require('../middleware/tenantMiddleware');

const router = express.Router();

// All setting routes are protected — only the authenticated admin sees their own Twilio settings
router.get('/',       protect, tenantMiddleware, getSettings);
router.post('/',      protect, tenantMiddleware, saveSettings);
router.post('/verify', protect, tenantMiddleware, verifyCredentials);

module.exports = router;