// models/User.js
// ─────────────────────────────────────────────────────────────────────────────
//  Root DB User model (dialer_root)
//  Stores superadmin + admin accounts. Agents live in tenant_<id> databases.
// ─────────────────────────────────────────────────────────────────────────────
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

// ── Plan tier → default feature limits lookup ─────────────────────────────
const PLAN_LIMITS = {
    starter: { maxAgents: 5, maxCampaigns: 3, allowedChannels: ['voice'] },
    professional: { maxAgents: 25, maxCampaigns: 15, allowedChannels: ['voice', 'sms'] },
    enterprise: { maxAgents: 999, maxCampaigns: 999, allowedChannels: ['voice', 'sms', 'mms', 'email'] },
};

const userSchema = new mongoose.Schema({
    // ── Identity ──────────────────────────────────────────────────────────────
    name: {
        type: String,
        required: [true, 'Name is required'],
        trim: true,
    },
    email: {
        type: String,
        required: [true, 'Email is required'],
        unique: true,
        trim: true,
        lowercase: true,
        match: [
            /^[\w+.-]+@[\w.-]+\.\w{2,}$/,
            'Please fill a valid email address',
        ],
    },
    // Optional: phone-based login — set instead of email for phone-number tenants.
    // When set, this is the login identifier. Email will be a generated internal placeholder.
    username: {
        type: String,
        unique: true,
        sparse: true,   // allows multiple docs with missing username
        trim: true,
    },
    password: {
        type: String,
        required: [true, 'Password is required'],
        minlength: [6, 'Password must be at least 6 characters long'],
        select: false,
    },

    // ── SaaS Role & Access ────────────────────────────────────────────────────
    role: {
        type: String,
        enum: ['superadmin', 'admin', 'agent'],
        default: 'admin',
    },
    isSuspended: {
        type: Boolean,
        default: false,
    },
    // The tenant DB name derived at account creation: tenant_<userId>
    tenantDbName: {
        type: String,
        default: null,
    },

    // ── Subscription & Billing ────────────────────────────────────────────────
    subscriptionStatus: {
        type: String,
        enum: ['active', 'trialing', 'past_due', 'canceled', 'inactive'],
        default: 'inactive',
    },
    planTier: {
        type: String,
        enum: ['starter', 'professional', 'enterprise'],
        default: 'starter',
    },
    paymentGateway: {
        type: String,
        enum: ['stripe', 'paypal', 'manual', 'cash', 'bank_transfer', 'crypto', 'other'],
        default: 'manual',
    },

    // ── Feature Flags / Plan Limits ───────────────────────────────────────────
    // Set automatically from planTier at provisioning. Can be overridden manually.
    limits: {
        maxAgents: { type: Number, default: 5 },
        maxCampaigns: { type: Number, default: 3 },
        allowedChannels: {
            type: [String],
            enum: ['voice', 'sms', 'mms', 'email'],
            default: ['voice'],
        },
    },

    // ── Profile Details ───────────────────────────────────────────────────────
    phone: { type: String, trim: true, default: '' },
    dob: { type: Date, default: null },
    addressLine1: { type: String, trim: true, default: '' },
    addressLine2: { type: String, trim: true, default: '' },
    state: { type: String, trim: true, default: '' },
    country: { type: String, trim: true, default: '' },

    // ── Preferences ───────────────────────────────────────────────────────────
    language: { type: String, default: 'en-US' },
    dateFormat: { type: String, default: 'MM/DD/YYYY' },

    // ── Notification Preferences ──────────────────────────────────────────────
    notifications: {
        securityAlerts: {
            unusualActivity: { type: Boolean, default: true },
            newBrowserSignIn: { type: Boolean, default: false },
        },
        newsUpdates: {
            salesAndNews: { type: Boolean, default: true },
            newFeatures: { type: Boolean, default: false },
            accountTips: { type: Boolean, default: true },
        },
    },
}, {
    timestamps: true // Automatically adds createdAt and updatedAt
});


// Hash password before saving
userSchema.pre('save', async function (next) {
    // Only run this function if password was actually modified
    if (!this.isModified('password')) return next();

    // Hash the password with cost of 12
    const salt = await bcrypt.genSalt(12);
    this.password = await bcrypt.hash(this.password, salt);
    next();
});

// Method to compare candidate password with the user's password
userSchema.methods.comparePassword = async function (candidatePassword) {
    return await bcrypt.compare(candidatePassword, this.password);
};

const User = mongoose.model('User', userSchema);

// Export PLAN_LIMITS so controllers can use it without re-defining
module.exports = User;
module.exports.PLAN_LIMITS = PLAN_LIMITS;