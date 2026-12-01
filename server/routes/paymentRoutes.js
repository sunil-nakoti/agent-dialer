// routes/paymentRoutes.js
// ─────────────────────────────────────────────────────────────────────────────
//  IMPORTANT: Stripe webhook MUST use express.raw() — mounted in app.js
//  BEFORE express.json() so the raw buffer is preserved for signature check.
//  PayPal webhook uses normal JSON parsing.
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const express = require('express');
const ctrl    = require('../controllers/paymentController');

// ── Webhook router (raw body — mounted separately in app.js) ─────────────────
const webhookRouter = express.Router();
webhookRouter.post('/stripe',  express.raw({ type: 'application/json' }), ctrl.stripeWebhook);
webhookRouter.post('/paypal',  express.json(), ctrl.paypalWebhook);

// ── Regular payment API (JSON body — mounted after express.json()) ────────────
const paymentRouter = express.Router();
paymentRouter.post('/stripe/create-session',         ctrl.createStripeSession);
paymentRouter.post('/paypal/create-subscription',    ctrl.createPayPalSubscription);

module.exports = { paymentRouter, webhookRouter };
