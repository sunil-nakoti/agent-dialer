// scripts/resetSuperAdmin.js
// Run with: node scripts/resetSuperAdmin.js
// Resets (or creates) the superadmin account using credentials from .env
'use strict';

require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const mongoose = require('mongoose');
const User = require('../models/User');

const EMAIL    = process.env.SUPER_ADMIN_EMAIL    || 'superadmin@admin.com';
const PASSWORD = process.env.SUPER_ADMIN_PASSWORD || 'Admin@1234!';
const NAME     = process.env.SUPER_ADMIN_NAME     || 'Super Admin';

async function run() {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('✅ Connected to MongoDB:', process.env.MONGO_URI);

    let user = await User.findOne({ role: 'superadmin' }).select('+password');

    if (user) {
        console.log(`Found existing superadmin: ${user.email}`);
        // Update email + password
        user.email    = EMAIL;
        user.password = PASSWORD; // pre-save hook will hash it
        user.name     = NAME;
        await user.save();
        console.log(`✅ Superadmin updated → email: ${EMAIL} | password: ${PASSWORD}`);
    } else {
        user = await User.create({
            name: NAME,
            email: EMAIL,
            password: PASSWORD,
            role: 'superadmin',
            subscriptionStatus: 'active',
            paymentGateway: 'manual',
            planTier: 'enterprise',
            limits: { maxAgents: 999, maxCampaigns: 999, allowedChannels: ['voice','sms','mms','email'] },
        });
        console.log(`✅ Superadmin created → email: ${EMAIL} | password: ${PASSWORD}`);
    }

    await mongoose.disconnect();
    process.exit(0);
}

run().catch(err => {
    console.error('❌ Error:', err.message);
    process.exit(1);
});
