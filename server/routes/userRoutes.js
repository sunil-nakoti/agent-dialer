// server/routes/userRoutes.js
//
// User profile routes — works for BOTH admin (root DB User) and agent (tenant DB Agent).
// getMe/updateMe detect role from req.user.role in the controller.
// getLoginLogs reads from root DB LoginLog — no tenantMiddleware needed there,
// but we include tenantMiddleware anyway for agents who may access tenant data in the future.
const express = require('express');
const router  = express.Router();
const { protect }          = require('../middleware/authMiddleware');
const { tenantMiddleware } = require('../middleware/tenantMiddleware');
const userController = require('../controllers/userController');

// Profile — admin reads from root DB User, agent reads from tenant DB Agent
// tenantMiddleware is needed for the agent path in updateMe
router.route('/profile')
  .get(protect, tenantMiddleware, userController.getMe)
  .put(protect, tenantMiddleware, userController.updateMe);

// Login logs — read from root DB LoginLog (no tenant model needed but middleware is harmless)
router.route('/login-logs')
  .get(protect, userController.getLoginLogs);

module.exports = router;