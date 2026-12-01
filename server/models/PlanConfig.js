// models/PlanConfig.js
// ─────────────────────────────────────────────────────────────────────────────
//  Root DB — stores editable plan configuration for all 3 tiers.
//  Super Admin can update prices, taglines, and feature limits from the UI.
//  Landing page reads from this collection via GET /api/plans (public).
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const mongoose = require('mongoose');

const featureSchema = new mongoose.Schema({
    text:     { type: String, required: true },
    included: { type: Boolean, default: true },
    soon:     { type: Boolean, default: false },
}, { _id: false });

const planConfigSchema = new mongoose.Schema({
    tier: {
        type: String,
        enum: ['starter', 'professional', 'enterprise'],
        required: true,
        unique: true,
    },
    label:    { type: String, required: true },
    price:    { type: Number, required: true },   // Monthly USD price
    tagline:  { type: String, default: '' },
    featured: { type: Boolean, default: false },  // "Most Popular" badge

    // Feature list shown on the pricing card
    features: { type: [featureSchema], default: [] },

    // Plan limits (synced from PLAN_LIMITS when updated)
    maxAgents:       { type: Number, default: 5 },
    maxCampaigns:    { type: Number, default: 3 },
    allowedChannels: { type: [String], default: ['voice'] },
}, { timestamps: true });

const PlanConfig = mongoose.model('PlanConfig', planConfigSchema);

// ── Default seed data ─────────────────────────────────────────────────────────
const DEFAULT_PLANS = [
    {
        tier: 'starter',
        label: 'Starter',
        price: 29,
        tagline: 'Perfect for small teams getting started',
        featured: false,
        maxAgents: 5,
        maxCampaigns: 3,
        allowedChannels: ['voice'],
        features: [
            { text: '5 Agent seats',             included: true  },
            { text: '3 Active campaigns',        included: true  },
            { text: 'Human-agent voice dialing', included: true  },
            { text: 'Twilio call routing',       included: true  },
            { text: 'Call logs & analytics',     included: true  },
            { text: 'DNC compliance tools',      included: true  },
            { text: 'SMS Automation',            included: false, soon: true },
            { text: 'MMS & Email channels',      included: false, soon: true },
        ],
    },
    {
        tier: 'professional',
        label: 'Professional',
        price: 79,
        tagline: 'For high-velocity sales teams scaling fast',
        featured: true,
        maxAgents: 25,
        maxCampaigns: 15,
        allowedChannels: ['voice', 'sms'],
        features: [
            { text: '25 Agent seats',             included: true  },
            { text: '15 Active campaigns',        included: true  },
            { text: 'Priority call routing',      included: true  },
            { text: 'Human-agent voice dialing',  included: true  },
            { text: 'Advanced analytics',         included: true  },
            { text: 'DNC + Compliance tools',     included: true  },
            { text: 'SMS Automation',             included: true,  soon: true },
            { text: 'MMS & Email channels',       included: false, soon: true },
        ],
    },
    {
        tier: 'enterprise',
        label: 'Enterprise',
        price: 199,
        tagline: 'Unlimited scale for enterprise operations',
        featured: false,
        maxAgents: 999,
        maxCampaigns: 999,
        allowedChannels: ['voice', 'sms', 'mms', 'email'],
        features: [
            { text: 'Unlimited agents',                included: true },
            { text: 'Unlimited campaigns',             included: true },
            { text: 'Priority + dedicated routing',    included: true },
            { text: 'Full omni-channel management',    included: true },
            { text: 'Voice + SMS + MMS + Email',       included: true },
            { text: 'Custom analytics & reporting',    included: true },
            { text: 'Dedicated onboarding support',    included: true },
            { text: 'SLA & uptime guarantee',          included: true },
        ],
    },
];

/**
 * Seed the 3 default plans if they don't already exist.
 * Call this once on server startup.
 */
async function seedPlanConfigs() {
    try {
        for (const plan of DEFAULT_PLANS) {
            await PlanConfig.updateOne(
                { tier: plan.tier },
                { $setOnInsert: plan },
                { upsert: true }
            );
        }
        console.log('[PlanConfig] Default plans seeded.');
    } catch (err) {
        console.error('[PlanConfig] Seeding failed:', err.message);
    }
}

module.exports = PlanConfig;
module.exports.seedPlanConfigs = seedPlanConfigs;
module.exports.DEFAULT_PLANS   = DEFAULT_PLANS;
