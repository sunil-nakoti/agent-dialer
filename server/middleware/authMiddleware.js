// server/middleware/authMiddleware.js
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  AUTHENTICATION MIDDLEWARE  (Multi-Tenant Aware)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//
//  JWT payload shapes:
//    Admin: { id, role: 'admin' }
//    Agent: { id, role: 'agent', tenantId }   ← tenantId added in multi-tenant
//
//  Root DB lookups (this file):
//    Admin → User model      (root DB — unchanging)
//    Agent → Agent model     (tenant DB, resolved via decoded.tenantId)
//
//  tenantMiddleware (next step) sets req.tenantDb for controllers.
//  protect only needs to verify identity — it does NOT set req.tenantDb.
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

'use strict';

const jwt = require('jsonwebtoken');
const User    = require('../models/User');      // Root DB — always
const { getTenantDb } = require('../db/connectionManager');
const { getModels }   = require('../models/tenantModels');

// ─── protect ─────────────────────────────────────────────────────────────────

const protect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    try {
      token = req.headers.authorization.split(' ')[1];

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      // decoded shape for admin: { id, role: 'admin', iat, exp }
      // decoded shape for agent: { id, role: 'agent', tenantId, iat, exp }

      let foundUser = null;

      if (decoded.role === 'admin' || decoded.role === 'superadmin') {
        // ── Admin / SuperAdmin: always on root DB ─────────────────────────
        foundUser = await User.findById(decoded.id).select('-password');

        if (!foundUser) {
          return res.status(401).json({
            message: 'Not authorized — admin account not found.',
          });
        }

        // ── Suspension gate — instant lockout regardless of valid token ───
        if (foundUser.isSuspended) {
          return res.status(403).json({
            message: 'Account suspended. Please contact support.',
            code: 'ACCOUNT_SUSPENDED',
          });
        }

        // ── Subscription payment gate (admin only, not superadmin) ────────
        // Allow access only if:
        //   - role is superadmin (always through)
        //   - subscriptionStatus is 'active' or 'trialing'
        //   - OR gateway is 'manual' and account is not suspended (manually provisioned)
        if (decoded.role === 'admin') {
          const blockedStatuses = ['past_due', 'canceled', 'inactive'];
          const isManual = foundUser.paymentGateway === 'manual';
          const subStatus = foundUser.subscriptionStatus || 'inactive';

          if (blockedStatuses.includes(subStatus) && !isManual) {
            return res.status(403).json({
              message: 'Access paused — your subscription payment is overdue. Please update your payment method or contact support.',
              code: 'PAYMENT_REQUIRED',
              subscriptionStatus: subStatus,
            });
          }
        }
      } else if (decoded.role === 'agent') {
        // ── Agent: lives in tenant DB ─────────────────────────────────────
        //
        // The JWT carries tenantId (the owning admin's _id), written when
        // the agent JWT is issued in agentController.loginAgent().
        // Without it (legacy tokens) we fall back gracefully.

        if (!decoded.tenantId) {
          return res.status(401).json({
            message:
              'Not authorized — agent token is missing tenantId. ' +
              'Please log in again to get an updated token.',
          });
        }

        const tenantDb = getTenantDb(decoded.tenantId);
        const { Agent } = getModels(tenantDb);

        foundUser = await Agent.findById(decoded.id).select('-password');

        if (!foundUser) {
          return res.status(401).json({
            message: 'Not authorized — agent account not found in tenant database.',
          });
        }

        // Attach tenantId onto req.user so tenantMiddleware can read it
        // without needing to decode the JWT a second time.
        foundUser = foundUser.toObject();
        foundUser.tenantId = decoded.tenantId;

      } else {
        return res.status(401).json({
          message: 'Not authorized — unknown user role in token.',
        });
      }

      // Normalise: foundUser might already be a plain object (agent path above)
      req.user = foundUser._doc
        ? { ...foundUser.toObject(), role: decoded.role }
        : { ...foundUser, role: decoded.role };

      next();

    } catch (error) {
      if (error.name === 'TokenExpiredError') {
        return res.status(401).json({
          message: 'Not authorized — token has expired. Please log in again.',
        });
      }
      if (error.name === 'JsonWebTokenError') {
        return res.status(401).json({
          message: 'Not authorized — invalid token.',
        });
      }
      console.error('[Auth] Token verification error:', error.message);
      return res.status(401).json({ message: 'Not authorized — token validation failed.' });
    }
  }

  if (!token) {
    return res.status(401).json({ message: 'Not authorized — no token provided.' });
  }
};

// ─── authorizeRoles ───────────────────────────────────────────────────────────

/**
 * Role-based access control middleware factory.
 * Usage: router.get('/admin-only', protect, authorizeRoles('admin'), handler)
 */
const authorizeRoles = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !req.user.role) {
      return res.status(403).json({ message: 'Not authorized — user role not defined.' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        message: `User role '${req.user.role}' is not authorized to access this route.`,
      });
    }
    next();
  };
};

module.exports = { protect, authorizeRoles };