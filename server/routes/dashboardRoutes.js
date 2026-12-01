// server/routes/dashboardRoutes.js
const express = require('express');
const router  = express.Router();
const { getDashboardStats } = require('../controllers/dashboardController');
const { protect }          = require('../middleware/authMiddleware');
const { tenantMiddleware } = require('../middleware/tenantMiddleware');

// Dashboard stats are always scoped to the authenticated admin's tenant
router.get('/stats', protect, tenantMiddleware, getDashboardStats);

module.exports = router;