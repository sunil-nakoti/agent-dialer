// utils/superAdminSeeder.js
// ─────────────────────────────────────────────────────────────────────────────
//  Called ONCE at app startup (app.js) after the root DB connection is ready.
//  Creates the Super Admin user in dialer_root if one does not already exist.
//  Credentials sourced from SUPER_ADMIN_EMAIL + SUPER_ADMIN_PASSWORD env vars.
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const User = require('../models/User');

async function seedSuperAdmin() {
    const email    = process.env.SUPER_ADMIN_EMAIL;
    const password = process.env.SUPER_ADMIN_PASSWORD;
    const name     = process.env.SUPER_ADMIN_NAME || 'Super Admin';

    if (!email || !password) {
        console.warn(
            '⚠️  [Seeder] SUPER_ADMIN_EMAIL or SUPER_ADMIN_PASSWORD not set. ' +
            'Super Admin account will NOT be created.'
        );
        return;
    }

    try {
        const existing = await User.findOne({ role: 'superadmin' });

        if (existing) {
            console.log(`✅ [Seeder] Super Admin already exists: ${existing.email}`);
            return;
        }

        const superAdmin = await User.create({
            name,
            email,
            password,           // Hashed by pre-save hook in User.js
            role: 'superadmin',
            subscriptionStatus: 'active',
            paymentGateway: 'manual',
            planTier: 'enterprise',
            limits: {
                maxAgents: 999,
                maxCampaigns: 999,
                allowedChannels: ['voice', 'sms', 'mms', 'email'],
            },
        });

        console.log(`✅ [Seeder] Super Admin created successfully: ${superAdmin.email}`);
    } catch (err) {
        console.error('❌ [Seeder] Failed to seed Super Admin:', err.message);
        // Do NOT crash the server — just warn
    }
}

module.exports = seedSuperAdmin;
