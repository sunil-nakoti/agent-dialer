// server/routes/compliance.js
const express = require('express');
const router  = express.Router();
const { protect, authorizeRoles } = require('../middleware/authMiddleware');
const { tenantMiddleware }        = require('../middleware/tenantMiddleware');

const {
  ensureGlobalSettings,
  getComplianceSettings,
  updateComplianceSettings,
  getComplianceMetrics,
  getComplianceViolations,
  logComplianceViolation,
  exportComplianceViolations,
} = require('../controllers/complianceController');

// ── Ensure tenant-scoped compliance settings document exists ───────────────
// ensureGlobalSettings now uses req.tenantDb — it must run AFTER tenantMiddleware.
// We apply protect + tenantMiddleware at the router level so every route below
// automatically has req.tenantDb set.
router.use(protect, tenantMiddleware, ensureGlobalSettings);

// ── Settings ────────────────────────────────────────────────────────────────
router.get('/settings',  getComplianceSettings);
router.post('/settings', authorizeRoles('admin'), updateComplianceSettings);

// ── Metrics & violations ────────────────────────────────────────────────────
router.get('/metrics',                getComplianceMetrics);
router.get('/violations',             getComplianceViolations);
router.post('/violations',            logComplianceViolation);
router.get('/violations/export',      authorizeRoles('admin'), exportComplianceViolations);

module.exports = router;