// routes/superAdminRoutes.js
// All routes protected — superadmin role required.
'use strict';

const express = require('express');
const { protect, authorizeRoles } = require('../middleware/authMiddleware');
const ctrl    = require('../controllers/superAdminController');
const gwCtrl  = require('../controllers/gatewayController');

const router = express.Router();

// Apply auth guards to every route in this file
router.use(protect, authorizeRoles('superadmin'));

// ── Dashboard metrics ─────────────────────────────────────────────────────────
router.get('/metrics', ctrl.getMetrics);

// ── Tenant management ─────────────────────────────────────────────────────────
router.get('/tenants',                         ctrl.listTenants);
router.post('/tenants',                        ctrl.provisionTenant);
router.delete('/tenants/:id',                  ctrl.deleteTenant);
router.patch('/tenants/:id/suspend',           ctrl.toggleSuspend);
router.patch('/tenants/:id/plan',              ctrl.updatePlan);
router.post('/tenants/:id/reset-password',     ctrl.resetTenantPassword);
router.patch('/tenants/:id/hold',              ctrl.holdService);
router.patch('/tenants/:id/billing',           ctrl.updateBilling);

// ── Payment dashboard ─────────────────────────────────────────────────────────
router.get('/payments',                        ctrl.getPayments);

// ── Plan config management ────────────────────────────────────────────────────
router.get('/plans',                           ctrl.getPlans);
router.put('/plans/:tier',                     ctrl.updatePlanConfig);

// ── Enquiry / lead management ─────────────────────────────────────────────────
router.get('/enquiries',                       ctrl.getEnquiries);
router.patch('/enquiries/:id',                 ctrl.updateEnquiryStatus);
router.delete('/enquiries/:id',                ctrl.deleteEnquiry);

// ── Gateway settings + live transactions ───────────────────────────────────
router.get('/gateway',                         gwCtrl.getGatewayConfigs);
router.put('/gateway/:provider',               gwCtrl.saveGatewayConfig);
router.post('/gateway/:provider/test',         gwCtrl.testGatewayConnection);
router.get('/gateway/transactions',            gwCtrl.getTransactions);
router.get('/gateway/tenant/:id/billing',      gwCtrl.getTenantBilling);
router.post('/gateway/stripe/refund',          gwCtrl.stripeRefund);

module.exports = router;
