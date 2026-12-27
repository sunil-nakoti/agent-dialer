// controllers/superAdminController.js
// ─────────────────────────────────────────────────────────────────────────────
//  v3: Added payment dashboard, plan settings, enquiry management
// ─────────────────────────────────────────────────────────────────────────────
//  All routes require: protect + authorizeRoles('superadmin')
//  Applied in superAdminRoutes.js — controllers stay clean.
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const User = require('../models/User');
const Subscription = require('../models/Subscription');
const Enquiry = require('../models/Enquiry');
const PlanConfig = require('../models/PlanConfig');
const { getTenantDb } = require('../db/connectionManager');
const { getModels } = require('../models/tenantModels');
const { sendWelcomeEmail } = require('../Services/emailService');
const crypto = require('crypto');
const { PLAN_LIMITS } = require('../models/User');

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Seed minimal baseline data into a freshly created tenant DB. */
async function seedTenantDb(tenantDb) {
    // Get the model factory for the tenant DB.
    // The models are registered lazily — calling getModels ensures they exist.
    getModels(tenantDb);
    // Additional seeding (default settings, etc.) can be added here in future.
}

/** Generate a cryptographically random temporary password. */
function generateTempPassword(length = 14) {
    return crypto.randomBytes(length).toString('base64').slice(0, length);
}

// ─── MRR helper ──────────────────────────────────────────────────────────────
const PLAN_MRR = { starter: 29, professional: 79, enterprise: 199 }; // USD

// ─── Controllers ─────────────────────────────────────────────────────────────

/**
 * GET /api/super-admin/metrics
 * Returns high-level platform KPIs.
 */
exports.getMetrics = async (req, res) => {
    try {
        const [totalAdmins, activeAdmins] = await Promise.all([
            User.countDocuments({ role: 'admin' }),
            User.countDocuments({ role: 'admin', subscriptionStatus: 'active' }),
        ]);

        // Simple MRR: sum plan prices of active subscriptions
        const activeUsers = await User.find(
            { role: 'admin', subscriptionStatus: 'active' },
            'planTier'
        );
        const mrr = activeUsers.reduce(
            (sum, u) => sum + (PLAN_MRR[u.planTier] || 0), 0
        );

        res.json({
            totalAdmins,
            activeAdmins,
            suspendedAdmins: await User.countDocuments({ role: 'admin', isSuspended: true }),
            mrr,
        });
    } catch (err) {
        console.error('[SuperAdmin] getMetrics error:', err);
        res.status(500).json({ message: 'Failed to load metrics.' });
    }
};

/**
 * GET /api/super-admin/tenants
 * Lists all admin-role users with their subscription data (paginated).
 */
exports.listTenants = async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page || '1', 10));
        const limit = Math.min(100, parseInt(req.query.limit || '20', 10));
        const skip = (page - 1) * limit;

        const [tenants, total] = await Promise.all([
            User.find({ role: 'admin' })
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .select('-password -notifications'),
            User.countDocuments({ role: 'admin' }),
        ]);

        // Attach subscription data
        const userIds = tenants.map(t => t._id);
        const subscriptions = await Subscription.find({ userId: { $in: userIds } });
        const subMap = Object.fromEntries(subscriptions.map(s => [s.userId.toString(), s]));

        const enriched = tenants.map(t => ({
            ...t.toObject(),
            subscription: subMap[t._id.toString()] || null,
        }));

        res.json({ tenants: enriched, total, page, limit });
    } catch (err) {
        console.error('[SuperAdmin] listTenants error:', err);
        res.status(500).json({ message: 'Failed to list tenants.' });
    }
};

/**
 * POST /api/super-admin/tenants
 * Manually provision a new admin + generate their tenant DB.
 * Body: { name, email, planTier, sendEmail? }
 */
exports.provisionTenant = async (req, res) => {
    try {
        const { name, email, phone, planTier = 'starter', sendEmail = true, maxAgents } = req.body;

        // Must provide either email or phone
        if (!name || (!email && !phone)) {
            return res.status(400).json({ message: 'Name and either email or phone number are required.' });
        }
        if (!['starter', 'professional', 'enterprise'].includes(planTier)) {
            return res.status(400).json({ message: 'Invalid planTier. Use starter, professional, or enterprise.' });
        }

        const isPhoneBased = !email && !!phone;
        const cleanPhone = phone ? phone.trim().replace(/\s+/g, '') : null;

        // For phone-based tenants: generate an internal placeholder email
        // Format: phone_<digits>@byocdialer.internal (never real, just satisfies unique constraint)
        const resolvedEmail = isPhoneBased
            ? `phone_${cleanPhone.replace(/\D/g, '')}@byocdialer.internal`
            : email.toLowerCase().trim();

        // Prevent duplicate by email OR phone username
        const dupQuery = isPhoneBased
            ? { $or: [{ email: resolvedEmail }, { username: cleanPhone }] }
            : { email: resolvedEmail };

        const existing = await User.findOne(dupQuery);
        if (existing) {
            return res.status(409).json({
                message: isPhoneBased
                    ? 'An account with this phone number already exists.'
                    : 'An account with this email already exists.',
            });
        }

        const tempPassword = generateTempPassword();
        const planLimits = { ...PLAN_LIMITS[planTier] };
        if (maxAgents && Number.isInteger(Number(maxAgents)) && Number(maxAgents) > 0) {
            planLimits.maxAgents = Number(maxAgents);
        }

        // 1. Create admin user in dialer_root
        const newUser = await User.create({
            name,
            email: resolvedEmail,
            ...(isPhoneBased && { username: cleanPhone }), // set username = phone for phone-based
            password: tempPassword,   // hashed by pre-save hook
            role: 'admin',
            subscriptionStatus: 'active',
            paymentGateway: 'manual',
            planTier,
            limits: planLimits,
        });

        // 2. Derive tenant DB name and persist it
        const tenantDbName = `tenant_${newUser._id}`;
        newUser.tenantDbName = tenantDbName;
        await newUser.save();

        // 3. Activate tenant DB (creates it lazily on first access)
        const tenantDb = getTenantDb(newUser._id.toString());
        await seedTenantDb(tenantDb);

        // 4. Create subscription record
        await Subscription.create({
            userId: newUser._id,
            gateway: 'manual',
            planTier,
            status: 'active',
        });

        // 5. Send welcome email (non-fatal if it fails; skipped for phone-only tenants)
        if (sendEmail && !isPhoneBased) {
            try {
                await sendWelcomeEmail({
                    to: resolvedEmail,
                    name,
                    // [Hydrogen 4] Original: loginUrl: `${process.env.APP_URL || 'https://yourapp.example.com'}/auth-login`,
                    loginUrl: `${process.env.APP_URL || 'https://novadial.nksny.com'}/auth-login`,
                    tempPassword,
                    planTier,
                });
            } catch (emailErr) {
                console.warn('[SuperAdmin] Welcome email failed (non-fatal):', emailErr.message);
            }
        }

        const safeUser = newUser.toObject();
        delete safeUser.password;

        res.status(201).json({
            message: 'Tenant provisioned successfully.',
            user: safeUser,
            tenantDbName,
            loginIdentifier: isPhoneBased ? cleanPhone : resolvedEmail,
            tempPassword: (sendEmail && !isPhoneBased) ? '(sent via email)' : tempPassword,
        });

    } catch (err) {
        console.error('[SuperAdmin] provisionTenant error:', err);
        if (err.name === 'ValidationError') {
            return res.status(400).json({ message: Object.values(err.errors).map(e => e.message).join('. ') });
        }
        res.status(500).json({ message: 'Failed to provision tenant.' });
    }
};

/**
 * DELETE /api/super-admin/tenants/:id
 * Permanently delete a tenant and all their data.
 *
 * Cleanup sequence:
 *  1. Drop the tenant's entire MongoDB database (tenant_<id>)
 *  2. Delete their User record from dialer_root
 *  3. Delete their Subscription record
 *  4. Delete their LoginLog entries
 *
 * This is irreversible — the route should only be called after confirmation.
 */
exports.deleteTenant = async (req, res) => {
    try {
        const { id } = req.params;

        const user = await User.findOne({ _id: id, role: 'admin' });
        if (!user) return res.status(404).json({ message: 'Admin tenant not found.' });

        const tenantDbName = user.tenantDbName || `tenant_${id}`;
        const results = { dbDropped: false, userDeleted: false, subDeleted: false, logsDeleted: 0 };

        // 1. Drop tenant DB (all their campaigns, contacts, agents, call logs, etc.)
        try {
            const tenantDb = getTenantDb(id.toString());
            await tenantDb.db.dropDatabase();
            results.dbDropped = true;
            console.log(`[SuperAdmin] Dropped tenant DB: ${tenantDbName}`);
        } catch (dbErr) {
            // DB may not exist yet if tenant never logged in — non-fatal
            console.warn(`[SuperAdmin] Could not drop tenant DB "${tenantDbName}" (may not exist):`, dbErr.message);
        }

        // 2. Delete subscription record
        try {
            const delSub = await Subscription.deleteOne({ userId: id });
            results.subDeleted = delSub.deletedCount > 0;
        } catch (subErr) {
            console.warn('[SuperAdmin] Failed to delete subscription:', subErr.message);
        }

        // 3. Delete login log entries
        try {
            const LoginLog = require('../models/LoginLog');
            const delLogs = await LoginLog.deleteMany({ userId: id });
            results.logsDeleted = delLogs.deletedCount;
        } catch (logErr) {
            console.warn('[SuperAdmin] Failed to delete login logs:', logErr.message);
        }

        // 4. Delete user from root DB (last — so we can still reference it above)
        await User.deleteOne({ _id: id });
        results.userDeleted = true;

        console.log(`[SuperAdmin] Tenant "${user.name}" (${id}) permanently deleted.`, results);

        res.json({
            message: `Tenant "${user.name}" has been permanently deleted.`,
            results,
        });
    } catch (err) {
        console.error('[SuperAdmin] deleteTenant error:', err);
        res.status(500).json({ message: 'Failed to delete tenant.', error: err.message });
    }
};

/**
 * PATCH /api/super-admin/tenants/:id/suspend
 * Toggle the isSuspended flag. Blocks the tenant's JWT on their next request.
 * Body: { suspend: boolean }
 */
exports.toggleSuspend = async (req, res) => {
    try {
        const { id } = req.params;
        const { suspend } = req.body; // true = suspend, false = reactivate

        if (typeof suspend !== 'boolean') {
            return res.status(400).json({ message: '`suspend` must be a boolean.' });
        }

        const user = await User.findOne({ _id: id, role: 'admin' });
        if (!user) {
            return res.status(404).json({ message: 'Admin tenant not found.' });
        }

        user.isSuspended = suspend;
        await user.save();

        res.json({
            message: suspend ? 'Tenant suspended.' : 'Tenant reactivated.',
            isSuspended: user.isSuspended,
        });
    } catch (err) {
        console.error('[SuperAdmin] toggleSuspend error:', err);
        res.status(500).json({ message: 'Failed to toggle suspension.' });
    }
};

/**
 * POST /api/super-admin/tenants/:id/reset-password
 * Generate a new secure temp password for the tenant and return it.
 * Optionally emails it if SMTP is configured.
 * Body: { password? } — if provided, uses that; otherwise auto-generates.
 */
exports.resetTenantPassword = async (req, res) => {
    try {
        const { id } = req.params;
        const { password: customPassword } = req.body || {};

        const user = await User.findOne({ _id: id, role: 'admin' });
        if (!user) {
            return res.status(404).json({ message: 'Admin tenant not found.' });
        }

        const newPassword = customPassword || generateTempPassword(14);
        user.password = newPassword; // hashed by pre-save hook
        await user.save();

        // Attempt email delivery (non-fatal)
        let emailSent = false;
        try {
            await sendWelcomeEmail({
                to: user.email,
                name: user.name,
                // [Hydrogen 4] Original: loginUrl: `${process.env.APP_URL || 'byocbyocdialer.nksny.com'}/auth-login`,
                loginUrl: `${process.env.APP_URL || 'https://novadial.nksny.com'}/auth-login`,
                tempPassword: newPassword,
                planTier: user.planTier || 'starter',
            });
            emailSent = true;
        } catch (emailErr) {
            console.warn('[SuperAdmin] Reset email failed (non-fatal):', emailErr.message);
        }

        res.json({
            message: 'Password reset successfully.',
            email: user.email,
            newPassword, // Always returned so Super Admin can share it manually
            emailSent,
        });
    } catch (err) {
        console.error('[SuperAdmin] resetTenantPassword error:', err);
        res.status(500).json({ message: 'Failed to reset password.' });
    }
};

/**
 * PATCH /api/super-admin/tenants/:id/plan
 * Change a tenant's plan tier and update their limits.
 * Body: { planTier }
 */
exports.updatePlan = async (req, res) => {
    try {
        const { id } = req.params;
        const { planTier } = req.body;

        if (!['starter', 'professional', 'enterprise'].includes(planTier)) {
            return res.status(400).json({ message: 'Invalid planTier.' });
        }

        const user = await User.findOne({ _id: id, role: 'admin' });
        if (!user) {
            return res.status(404).json({ message: 'Admin tenant not found.' });
        }

        const planCfg = await PlanConfig.findOne({ tier: planTier }).lean();
        const fallbackLimits = PLAN_LIMITS[planTier] || { maxAgents: 5, maxCampaigns: 3, allowedChannels: ['voice'] };
        const planLimits = {
            maxAgents: planCfg?.maxAgents ?? fallbackLimits.maxAgents,
            maxCampaigns: planCfg?.maxCampaigns ?? fallbackLimits.maxCampaigns,
            allowedChannels: planCfg?.allowedChannels?.length ? planCfg.allowedChannels : fallbackLimits.allowedChannels,
        };
        user.planTier = planTier;
        user.limits = planLimits;
        await user.save();

        // Sync subscription record
        await Subscription.findOneAndUpdate(
            { userId: id },
            { planTier, status: 'active' },
            { upsert: true }
        );

        res.json({ message: 'Plan updated.', planTier, limits: planLimits });
    } catch (err) {
        console.error('[SuperAdmin] updatePlan error:', err);
        res.status(500).json({ message: 'Failed to update plan.' });
    }
};

/**
 * PATCH /api/super-admin/tenants/:id/billing
 * Manually update payment/billing info for a tenant.
 * Super Admin can record any payment method, status, and optionally add an invoice entry.
 *
 * Body: {
 *   gateway?,          // 'stripe' | 'paypal' | 'manual' | 'cash' | 'bank_transfer' | 'crypto' | 'other'
 *   status?,           // 'active' | 'trialing' | 'past_due' | 'canceled' | 'inactive'
 *   planTier?,         // 'starter' | 'professional' | 'enterprise'
 *   periodStart?,      // ISO date string
 *   periodEnd?,        // ISO date string
 *   amountPaid?,       // number in USD (will be stored as cents × 100)
 *   currency?,         // 'usd' | 'eur' | etc.
 *   paymentNote?,      // free-text reference/note e.g. "Cash paid in person - receipt #42"
 *   addInvoice?        // boolean — whether to create an invoice entry for amountPaid
 * }
 */
exports.updateBilling = async (req, res) => {
    try {
        const { id } = req.params;
        const {
            gateway, status, planTier,
            periodStart, periodEnd,
            amountPaid, currency = 'usd',
            paymentNote,
            addInvoice = false,
        } = req.body;

        const VALID_GATEWAYS = ['stripe', 'paypal', 'manual', 'cash', 'bank_transfer', 'crypto', 'other'];
        const VALID_STATUSES = ['active', 'trialing', 'past_due', 'canceled', 'inactive'];
        const VALID_PLANS = ['starter', 'professional', 'enterprise'];

        if (gateway && !VALID_GATEWAYS.includes(gateway)) {
            return res.status(400).json({ message: `Invalid gateway. Valid: ${VALID_GATEWAYS.join(', ')}` });
        }
        if (status && !VALID_STATUSES.includes(status)) {
            return res.status(400).json({ message: `Invalid status. Valid: ${VALID_STATUSES.join(', ')}` });
        }
        if (planTier && !VALID_PLANS.includes(planTier)) {
            return res.status(400).json({ message: `Invalid planTier. Valid: ${VALID_PLANS.join(', ')}` });
        }

        const user = await User.findOne({ _id: id, role: 'admin' });
        if (!user) return res.status(404).json({ message: 'Admin tenant not found.' });

        // 1. Update User billing fields
        const userUpdates = {};
        if (gateway) userUpdates.paymentGateway = gateway;
        if (status) userUpdates.subscriptionStatus = status;
        if (planTier) {
            userUpdates.planTier = planTier;
            userUpdates.limits = PLAN_LIMITS[planTier];
        }
        if (Object.keys(userUpdates).length) {
            await User.findByIdAndUpdate(id, userUpdates);
        }

        // 2. Build subscription update payload
        const subUpdate = {};
        if (gateway) subUpdate.gateway = gateway;
        if (status) subUpdate.status = status;
        if (planTier) subUpdate.planTier = planTier;
        if (periodStart) subUpdate.currentPeriodStart = new Date(periodStart);
        if (periodEnd) subUpdate.currentPeriodEnd = new Date(periodEnd);
        if (paymentNote) subUpdate.paymentNote = paymentNote;  // stored on Subscription

        // 3. Optionally push an invoice entry
        const pushOps = {};
        if (addInvoice && amountPaid != null) {
            pushOps.invoices = {
                invoiceId: `manual_${Date.now()}`,
                amount: Math.round(parseFloat(amountPaid) * 100), // store in cents
                currency: currency.toLowerCase(),
                paidAt: new Date(),
                hostedUrl: paymentNote || null,
            };
        }

        const finalSub = await Subscription.findOneAndUpdate(
            { userId: id },
            {
                $set: subUpdate,
                ...(pushOps.invoices ? { $push: pushOps } : {}),
            },
            { new: true, upsert: true }
        );

        res.json({
            message: 'Billing updated successfully.',
            subscription: finalSub,
        });
    } catch (err) {
        console.error('[SuperAdmin] updateBilling error:', err);
        res.status(500).json({ message: 'Failed to update billing.', error: err.message });
    }
};

// ─────────────────────────────────────────────────────────────────────────────
//  PAYMENT DASHBOARD
// ─────────────────────────────────────────────────────────────────────────────

/**
 * GET /api/super-admin/payments
 * Returns all tenants with their full subscription + invoice data.
 */
exports.getPayments = async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page || '1', 10));
        const limit = Math.min(100, parseInt(req.query.limit || '20', 10));
        const skip = (page - 1) * limit;

        const [tenants, total] = await Promise.all([
            User.find({ role: 'admin' })
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .select('name email planTier subscriptionStatus paymentGateway isSuspended createdAt'),
            User.countDocuments({ role: 'admin' }),
        ]);

        const userIds = tenants.map(t => t._id);
        const subscriptions = await Subscription.find({ userId: { $in: userIds } });
        const subMap = Object.fromEntries(subscriptions.map(s => [s.userId.toString(), s]));

        const now = new Date();
        const enriched = tenants.map(t => {
            const sub = subMap[t._id.toString()] || null;
            let overduedays = 0;
            if (sub && sub.status === 'past_due' && sub.updatedAt) {
                overduedays = Math.floor((now - new Date(sub.updatedAt)) / (1000 * 60 * 60 * 24));
            }
            return {
                ...t.toObject(),
                subscription: sub,
                overduedays,
                lastPaidAt: sub?.invoices?.length
                    ? sub.invoices[sub.invoices.length - 1].paidAt
                    : null,
                lastAmount: sub?.invoices?.length
                    ? sub.invoices[sub.invoices.length - 1].amount
                    : null,
            };
        });

        res.json({ payments: enriched, total, page, limit });
    } catch (err) {
        console.error('[SuperAdmin] getPayments error:', err);
        res.status(500).json({ message: 'Failed to load payment data.' });
    }
};

/**
 * PATCH /api/super-admin/tenants/:id/hold
 * Hold (suspend) or unhold a tenant service immediately.
 * Body: { hold: boolean }
 */
exports.holdService = async (req, res) => {
    try {
        const { id } = req.params;
        const { hold } = req.body;

        if (typeof hold !== 'boolean') {
            return res.status(400).json({ message: '`hold` must be a boolean.' });
        }

        const user = await User.findOne({ _id: id, role: 'admin' });
        if (!user) return res.status(404).json({ message: 'Tenant not found.' });

        user.isSuspended = hold;
        if (hold) user.subscriptionStatus = 'past_due';
        await user.save();

        res.json({
            message: hold ? 'Service held — tenant access blocked.' : 'Service restored.',
            isSuspended: user.isSuspended,
        });
    } catch (err) {
        console.error('[SuperAdmin] holdService error:', err);
        res.status(500).json({ message: 'Failed to update hold status.' });
    }
};

// ─────────────────────────────────────────────────────────────────────────────
//  PLAN CONFIG MANAGEMENT
// ─────────────────────────────────────────────────────────────────────────────

/**
 * GET /api/super-admin/plans
 * Returns editable plan configs for all 3 tiers.
 */
exports.getPlans = async (req, res) => {
    try {
        const plans = await PlanConfig.find({}).sort({ price: 1 }).lean();
        res.json({ plans });
    } catch (err) {
        console.error('[SuperAdmin] getPlans error:', err);
        res.status(500).json({ message: 'Failed to load plans.' });
    }
};

/**
 * PUT /api/super-admin/plans/:tier
 * Update a plan's display config (price, tagline, features, limits).
 * Body: { label, price, tagline, featured, features, maxAgents, maxCampaigns, allowedChannels }
 */
function syncPlanFeaturesWithLimits(rawFeatures, { maxAgents, maxCampaigns }) {
    const list = Array.isArray(rawFeatures) ? rawFeatures.map(f => ({
        text: String(f?.text || '').trim(),
        included: f?.included !== false,
        soon: Boolean(f?.soon),
    })).filter(f => f.text) : [];

    if (maxAgents !== undefined && Number.isFinite(Number(maxAgents))) {
        const n = Number(maxAgents);
        const labelText = n >= 999 ? 'Unlimited agents' : `${n} Agent seat${n === 1 ? '' : 's'}`;
        const idx = list.findIndex(f => /\bagent\s*seats?\b|\bunlimited\s*agents?\b/i.test(f.text));
        if (idx >= 0) list[idx] = { ...list[idx], text: labelText, included: true };
        else list.unshift({ text: labelText, included: true, soon: false });
    }

    if (maxCampaigns !== undefined && Number.isFinite(Number(maxCampaigns))) {
        const c = Number(maxCampaigns);
        const campText = c >= 999 ? 'Unlimited campaigns' : `${c} Active campaign${c === 1 ? '' : 's'}`;
        const idx = list.findIndex(f => /\bactive\s*campaigns?\b|\bunlimited\s*campaigns?\b/i.test(f.text));
        if (idx >= 0) list[idx] = { ...list[idx], text: campText, included: true };
        else list.splice(1, 0, { text: campText, included: true, soon: false });
    }

    return list;
}

exports.updatePlanConfig = async (req, res) => {
    try {
        const { tier } = req.params;
        if (!['starter', 'professional', 'enterprise'].includes(tier)) {
            return res.status(400).json({ message: 'Invalid plan tier.' });
        }

        const {
            label, price, tagline, featured,
            features, maxAgents, maxCampaigns, allowedChannels,
        } = req.body;

        const existingPlan = await PlanConfig.findOne({ tier }).lean();
        const updates = {};
        if (label !== undefined) updates.label = label;
        if (price !== undefined) updates.price = Number(price);
        if (tagline !== undefined) updates.tagline = tagline;
        if (featured !== undefined) updates.featured = Boolean(featured);
        if (maxAgents !== undefined) updates.maxAgents = Number(maxAgents);
        if (maxCampaigns !== undefined) updates.maxCampaigns = Number(maxCampaigns);
        if (allowedChannels !== undefined) updates.allowedChannels = allowedChannels;

        const baseFeatures = features !== undefined ? features : (existingPlan?.features || []);
        updates.features = syncPlanFeaturesWithLimits(baseFeatures, {
            maxAgents: updates.maxAgents,
            maxCampaigns: updates.maxCampaigns,
        });

        const plan = await PlanConfig.findOneAndUpdate(
            { tier },
            { $set: updates },
            { new: true, upsert: true, runValidators: true }
        );

        // Also update PLAN_LIMITS in-memory + any active tenants on this tier
        if (maxAgents !== undefined || maxCampaigns !== undefined || allowedChannels !== undefined) {
            const newLimits = {
                maxAgents: updates.maxAgents ?? PLAN_LIMITS[tier].maxAgents,
                maxCampaigns: updates.maxCampaigns ?? PLAN_LIMITS[tier].maxCampaigns,
                allowedChannels: updates.allowedChannels ?? PLAN_LIMITS[tier].allowedChannels,
            };
            if (PLAN_LIMITS[tier]) Object.assign(PLAN_LIMITS[tier], newLimits);
            // Update all tenants on this tier with new limits
            await User.updateMany(
                { role: 'admin', planTier: tier },
                { $set: { limits: newLimits } }
            );
        }

        res.json({ message: 'Plan config updated.', plan });
    } catch (err) {
        console.error('[SuperAdmin] updatePlanConfig error:', err);
        res.status(500).json({ message: 'Failed to update plan config.' });
    }
};

// ─────────────────────────────────────────────────────────────────────────────
//  ENQUIRY MANAGEMENT
// ─────────────────────────────────────────────────────────────────────────────

/**
 * GET /api/super-admin/enquiries
 * Lists all landing page leads (paginated).
 */
exports.getEnquiries = async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page || '1', 10));
        const limit = Math.min(100, parseInt(req.query.limit || '20', 10));
        const skip = (page - 1) * limit;
        const status = req.query.status; // optional filter

        const filter = status ? { status } : {};

        const [enquiries, total] = await Promise.all([
            Enquiry.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
            Enquiry.countDocuments(filter),
        ]);

        const counts = await Enquiry.aggregate([
            { $group: { _id: '$status', count: { $sum: 1 } } },
        ]);
        const statusCounts = Object.fromEntries(counts.map(c => [c._id, c.count]));

        res.json({ enquiries, total, page, limit, statusCounts });
    } catch (err) {
        console.error('[SuperAdmin] getEnquiries error:', err);
        res.status(500).json({ message: 'Failed to load enquiries.' });
    }
};

/**
 * PATCH /api/super-admin/enquiries/:id
 * Update enquiry status.
 * Body: { status: 'new' | 'contacted' | 'converted' | 'closed' }
 */
exports.updateEnquiryStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;

        const valid = ['new', 'contacted', 'converted', 'closed'];
        if (!valid.includes(status)) {
            return res.status(400).json({ message: `Invalid status. Use: ${valid.join(', ')}.` });
        }

        const enquiry = await Enquiry.findByIdAndUpdate(id, { status }, { new: true });
        if (!enquiry) return res.status(404).json({ message: 'Enquiry not found.' });

        res.json({ message: 'Status updated.', enquiry });
    } catch (err) {
        console.error('[SuperAdmin] updateEnquiryStatus error:', err);
        res.status(500).json({ message: 'Failed to update enquiry.' });
    }
};

/**
 * DELETE /api/super-admin/enquiries/:id
 * Delete an enquiry.
 */
exports.deleteEnquiry = async (req, res) => {
    try {
        await Enquiry.findByIdAndDelete(req.params.id);
        res.json({ message: 'Enquiry deleted.' });
    } catch (err) {
        console.error('[SuperAdmin] deleteEnquiry error:', err);
        res.status(500).json({ message: 'Failed to delete enquiry.' });
    }
};
