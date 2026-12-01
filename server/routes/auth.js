// routes/auth.js
// POST /register is intentionally disabled — returns 410 Gone from controller.
// New admin accounts are provisioned via Super Admin dashboard or payment webhooks.
const express = require('express');
const authController = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router();

// ⛔ Public registration disabled (returns 410 Gone)
router.post('/register', authController.register);

// Authentication
router.post('/login', authController.login);
router.post('/logout', authController.logout);

// Password management (protected)
router.post('/change-password', protect, authController.updatePassword);

module.exports = router;