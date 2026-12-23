// server/routes/callLogRoutes.js
const express = require('express');
const router  = express.Router();
const callLogController    = require('../controllers/callLogController');
const { protect }          = require('../middleware/authMiddleware');
const { tenantMiddleware } = require('../middleware/tenantMiddleware');

// Both admin (sees all their logs) and agent (sees own logs) — role filtering in controller
router.get('/call-logs', protect, tenantMiddleware, callLogController.getCallLogs);
router.get('/call-logs/:id/recording', protect, tenantMiddleware, callLogController.streamRecording);

module.exports = router;