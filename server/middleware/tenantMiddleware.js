// server/middleware/tenantMiddleware.js
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  TENANT RESOLUTION MIDDLEWARE  (multi-role aware)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//
//  Must run AFTER protect middleware.
//
//  Tenant resolution rules:
//    Admin  → req.user._id   is the tenantId  (admin IS the tenant owner)
//    Agent  → req.user.tenantId  (set by protect via JWT decoded.tenantId)
//
//  Sets:
//    req.tenantDb  — Mongoose Connection for this tenant's isolated database
//    req.tenantId  — string tenantId (useful for building webhook URLs)
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

'use strict';

const { getTenantDb } = require('../db/connectionManager');

const tenantMiddleware = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      message: 'Not authorized — tenant context requires authentication.',
    });
  }

  let tenantId;

  if (req.user.role === 'admin') {
    // Admin's own _id is their tenantId
    tenantId = req.user._id ? req.user._id.toString() : null;
  } else if (req.user.role === 'agent') {
    // Agent's tenantId was injected by protect from the JWT payload
    tenantId = req.user.tenantId || null;
  }

  if (!tenantId) {
    console.error(
      `[TenantMiddleware] Cannot resolve tenantId for role="${req.user.role}".`,
      'req.user:', JSON.stringify({ _id: req.user._id, role: req.user.role, tenantId: req.user.tenantId })
    );
    return res.status(401).json({
      message: 'Not authorized — tenant context could not be established.',
    });
  }

  try {
    req.tenantDb = getTenantDb(tenantId);
    req.tenantId = tenantId;
    next();
  } catch (err) {
    console.error(`[TenantMiddleware] getTenantDb failed for tenantId="${tenantId}":`, err.message);
    return res.status(503).json({
      message: 'Database context temporarily unavailable. Please try again.',
    });
  }
};

module.exports = { tenantMiddleware };
