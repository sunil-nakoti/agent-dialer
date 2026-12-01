// models/Subscription.js
// ─────────────────────────────────────────────────────────────────────────────
//  Root DB — tracks billing state for each admin tenant.
//  Created/updated exclusively by payment webhook handlers.
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const mongoose = require('mongoose');

const invoiceSchema = new mongoose.Schema({
    invoiceId:   { type: String, required: true },
    amount:      { type: Number, required: true }, // in smallest currency unit (cents / paise)
    currency:    { type: String, default: 'usd' },
    paidAt:      { type: Date, default: Date.now },
    hostedUrl:   { type: String, default: null }, // Stripe hosted invoice URL
}, { _id: false });

const subscriptionSchema = new mongoose.Schema({
    // Admin user this subscription belongs to
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        unique: true,
    },

    // Gateway-specific IDs
    gateway: {
        type: String,
        enum: ['stripe', 'paypal', 'manual'],
        required: true,
    },
    gatewaySubscriptionId: { type: String, default: null }, // Stripe sub_xxx / PayPal I-xxx
    gatewayCustomerId:     { type: String, default: null }, // Stripe cus_xxx / PayPal customer id

    // Current plan
    planId:  { type: String, default: null }, // Stripe price_xxx / PayPal plan ID
    planTier: {
        type: String,
        enum: ['starter', 'professional', 'enterprise'],
        default: 'starter',
    },

    // Lifecycle
    status: {
        type: String,
        enum: ['active', 'trialing', 'past_due', 'canceled', 'inactive'],
        default: 'inactive',
    },
    currentPeriodStart: { type: Date, default: null },
    currentPeriodEnd:   { type: Date, default: null },
    canceledAt:         { type: Date, default: null },

    // Payment history
    invoices: { type: [invoiceSchema], default: [] },

    // Manual payment notes from SuperAdmin (free text: receipt #, bank ref, etc.)
    paymentNote: { type: String, default: null, trim: true },

}, { timestamps: true });

const Subscription = mongoose.model('Subscription', subscriptionSchema);
module.exports = Subscription;
