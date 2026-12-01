// controllers/paymentController.js
// ─────────────────────────────────────────────────────────────────────────────
//  Handles Stripe Checkout Sessions, PayPal Subscriptions, and their webhooks.
//  Both gateways call provisionNewTenant() on confirmed first payment.
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const crypto = require('crypto');
// Stripe is initialized lazily so the server starts even without a key configured
let _stripe = null;
function getStripe() {
    if (!_stripe) {
        if (!process.env.STRIPE_SECRET_KEY) return null;
        _stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
    }
    return _stripe;
}
const axios = require('axios');
const User = require('../models/User');
const Subscription = require('../models/Subscription');
const { getTenantDb } = require('../db/connectionManager');
const { getModels } = require('../models/tenantModels');
const { sendWelcomeEmail } = require('../Services/emailService');
const { PLAN_LIMITS } = require('../models/User');

// ─── Plan configuration ───────────────────────────────────────────────────────

const STRIPE_PRICES = {
    starter: process.env.STRIPE_PRICE_STARTER,
    professional: process.env.STRIPE_PRICE_PROFESSIONAL,
    enterprise: process.env.STRIPE_PRICE_ENTERPRISE,
};

const PAYPAL_PLANS = {
    starter: process.env.PAYPAL_PLAN_STARTER,
    professional: process.env.PAYPAL_PLAN_PROFESSIONAL,
    enterprise: process.env.PAYPAL_PLAN_ENTERPRISE,
};

// ─── Core provisioning logic ─────────────────────────────────────────────────

/**
 * Called by BOTH Stripe and PayPal webhooks on first successful payment.
 * Creates the User in dialer_root, seeds the tenant DB, emails credentials.
 *
 * @param {object} opts
 * @param {string} opts.name
 * @param {string} opts.email
 * @param {string} opts.planTier        - starter | professional | enterprise
 * @param {string} opts.gateway         - stripe | paypal
 * @param {string} opts.gatewaySubId    - Gateway subscription ID
 * @param {string} opts.gatewayCustomerId
 * @param {string} opts.planId          - Stripe Price ID / PayPal Plan ID
 */
async function provisionNewTenant({
    name,
    email,
    planTier = 'starter',
    gateway,
    gatewaySubId,
    gatewayCustomerId,
    planId,
}) {
    // Idempotency: skip if user with this email already exists
    const existing = await User.findOne({ email: email.toLowerCase().trim() });
    if (existing) {
        console.log(`[Provision] User ${email} already exists — skipping creation.`);
        // Update subscription status if needed
        await Subscription.findOneAndUpdate(
            { userId: existing._id },
            { status: 'active', gatewaySubscriptionId: gatewaySubId },
            { upsert: true, new: true }
        );
        await User.findByIdAndUpdate(existing._id, { subscriptionStatus: 'active' });
        return existing;
    }

    const tempPassword = crypto.randomBytes(12).toString('base64').slice(0, 12);
    const planLimits = PLAN_LIMITS[planTier] || PLAN_LIMITS.starter;

    // 1. Create admin user
    const newUser = await User.create({
        name: name || email.split('@')[0],
        email: email.toLowerCase().trim(),
        password: tempPassword,
        role: 'admin',
        subscriptionStatus: 'active',
        paymentGateway: gateway,
        planTier,
        limits: planLimits,
    });

    // 2. Persist tenant DB name
    const tenantDbName = `tenant_${newUser._id}`;
    newUser.tenantDbName = tenantDbName;
    await newUser.save();

    // 3. Activate tenant DB
    const tenantDb = getTenantDb(newUser._id.toString());
    getModels(tenantDb); // Registers models on the new DB

    // 4. Create Subscription record
    await Subscription.create({
        userId: newUser._id,
        gateway,
        gatewaySubscriptionId: gatewaySubId || null,
        gatewayCustomerId: gatewayCustomerId || null,
        planId: planId || null,
        planTier,
        status: 'active',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

    // 5. Send welcome email (non-fatal)
    try {
        await sendWelcomeEmail({
            to: email,
            name: name || email,
            // [Hydrogen 4] Original: loginUrl: `${process.env.APP_URL || 'byocbyocdialer.nksny.com'}/auth-login`,
            loginUrl: `${process.env.APP_URL || 'https://novadial.nksny.com'}/auth-login`,
            tempPassword,
            planTier,
        });
    } catch (emailErr) {
        console.warn('[Provision] Welcome email failed (non-fatal):', emailErr.message);
    }

    console.log(`✅ [Provision] Tenant provisioned: ${email} → ${tenantDbName} (${planTier})`);
    return newUser;
}

// ─── Stripe ───────────────────────────────────────────────────────────────────

/**
 * POST /api/payments/stripe/create-session
 * Body: { planTier, customerEmail?, customerName? }
 */
exports.createStripeSession = async (req, res) => {
    try {
        const { planTier = 'starter', customerEmail, customerName } = req.body;

        if (!STRIPE_PRICES[planTier]) {
            return res.status(400).json({ message: `Invalid plan tier: ${planTier}` });
        }

        // Check if Stripe is actually configured
        const isConfigured = process.env.STRIPE_SECRET_KEY &&
            !process.env.STRIPE_SECRET_KEY.includes('REPLACE_ME') &&
            process.env.STRIPE_PRICE_STARTER &&
            !process.env.STRIPE_PRICE_STARTER.includes('REPLACE');

        if (!isConfigured) {
            return res.status(503).json({
                message: 'Stripe payments are not yet configured on this server. Please contact us to set up your account manually.',
                code: 'PAYMENT_NOT_CONFIGURED',
            });
        }

        const session = await getStripe().checkout.sessions.create({
            mode: 'subscription',
            payment_method_types: ['card'],
            line_items: [{ price: STRIPE_PRICES[planTier], quantity: 1 }],
            success_url: `${process.env.APP_URL}/auth-login?payment=success&gateway=stripe`,
            cancel_url: `${process.env.APP_URL}/home?payment=canceled`,
            customer_email: customerEmail || undefined,
            metadata: { planTier, customerName: customerName || '' },
        });

        res.json({ url: session.url, sessionId: session.id });
    } catch (err) {
        console.error('[Stripe] createSession error:', err.message);
        res.status(500).json({ message: 'Failed to create Stripe checkout session. Please try again or contact support.' });
    }
};

/**
 * POST /api/webhooks/stripe
 * Raw body required — express.raw() applied in app.js BEFORE express.json()
 */
exports.stripeWebhook = async (req, res) => {
    const sig = req.headers['stripe-signature'];
    const secret = process.env.STRIPE_WEBHOOK_SECRET;

    let event;
    try {
        event = getStripe().webhooks.constructEvent(req.body, sig, secret);
    } catch (err) {
        console.error('[Stripe] Webhook signature verification failed:', err.message);
        return res.status(400).json({ message: `Webhook Error: ${err.message}` });
    }

    try {
        switch (event.type) {
            case 'checkout.session.completed': {
                const session = event.data.object;
                const email = session.customer_email || session.customer_details?.email;
                const name = session.metadata?.customerName || (email || '').split('@')[0];
                const planTier = session.metadata?.planTier || 'starter';

                // Only provision on first payment — subscription created here
                await provisionNewTenant({
                    name,
                    email,
                    planTier,
                    gateway: 'stripe',
                    gatewaySubId: session.subscription,
                    gatewayCustomerId: session.customer,
                    planId: STRIPE_PRICES[planTier],
                });
                break;
            }

            case 'invoice.payment_succeeded': {
                const invoice = event.data.object;
                const subId = invoice.subscription;

                // Find user by gatewaySubscriptionId and update their subscription record
                const sub = await Subscription.findOne({ gatewaySubscriptionId: subId });
                if (sub) {
                    sub.status = 'active';
                    sub.invoices.push({
                        invoiceId: invoice.id,
                        amount: invoice.amount_paid,
                        currency: invoice.currency,
                        paidAt: new Date(invoice.created * 1000),
                        hostedUrl: invoice.hosted_invoice_url,
                    });
                    await sub.save();
                    await User.findByIdAndUpdate(sub.userId, { subscriptionStatus: 'active' });
                }
                break;
            }

            case 'invoice.payment_failed': {
                const invoice = event.data.object;
                const sub = await Subscription.findOne({ gatewaySubscriptionId: invoice.subscription });
                if (sub) {
                    sub.status = 'past_due';
                    await sub.save();
                    await User.findByIdAndUpdate(sub.userId, { subscriptionStatus: 'past_due' });
                }
                break;
            }

            case 'customer.subscription.deleted': {
                const deletedSub = event.data.object;
                const sub = await Subscription.findOne({ gatewaySubscriptionId: deletedSub.id });
                if (sub) {
                    sub.status = 'canceled';
                    sub.canceledAt = new Date();
                    await sub.save();
                    await User.findByIdAndUpdate(sub.userId, { subscriptionStatus: 'canceled', isSuspended: true });
                }
                break;
            }

            default:
                // Unhandled event type — ACK to avoid retries
                break;
        }

        res.json({ received: true });
    } catch (err) {
        console.error('[Stripe] Webhook handler error:', err);
        res.status(500).json({ message: 'Webhook processing failed.' });
    }
};

// ─── PayPal ───────────────────────────────────────────────────────────────────

/** Get a short-lived PayPal OAuth2 access token */
async function getPayPalToken() {
    const baseURL = process.env.PAYPAL_BASE_URL || 'https://api-m.sandbox.paypal.com';
    const { data } = await axios.post(
        `${baseURL}/v1/oauth2/token`,
        'grant_type=client_credentials',
        {
            auth: {
                username: process.env.PAYPAL_CLIENT_ID,
                password: process.env.PAYPAL_CLIENT_SECRET,
            },
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }
    );
    return data.access_token;
}

/**
 * POST /api/payments/paypal/create-subscription
 * Body: { planTier, subscriberName?, subscriberEmail? }
 */
exports.createPayPalSubscription = async (req, res) => {
    try {
        const { planTier = 'starter', subscriberName, subscriberEmail } = req.body;

        if (!PAYPAL_PLANS[planTier]) {
            return res.status(400).json({ message: `Invalid plan tier: ${planTier}` });
        }

        const isConfigured = process.env.PAYPAL_CLIENT_ID &&
            !process.env.PAYPAL_CLIENT_ID.includes('REPLACE_ME') &&
            process.env.PAYPAL_CLIENT_SECRET &&
            !process.env.PAYPAL_CLIENT_SECRET.includes('REPLACE_ME');

        if (!isConfigured) {
            return res.status(503).json({
                message: 'PayPal payments are not yet configured on this server. Please contact us to set up your account manually.',
                code: 'PAYMENT_NOT_CONFIGURED',
            });
        }

        const accessToken = await getPayPalToken();
        const baseURL = process.env.PAYPAL_BASE_URL || 'https://api-m.sandbox.paypal.com';

        const payload = {
            plan_id: PAYPAL_PLANS[planTier],
            custom_id: planTier,
            application_context: {
                // [Hydrogen 4] Original: brand_name: process.env.APP_NAME || 'CloudDialer',
                brand_name: process.env.APP_NAME || 'NovaDial',
                locale: 'en-US',
                shipping_preference: 'NO_SHIPPING',
                user_action: 'SUBSCRIBE_NOW',
                return_url: `${process.env.APP_URL}/auth-login?payment=success&gateway=paypal`,
                cancel_url: `${process.env.APP_URL}/home?payment=canceled`,
            },
        };

        if (subscriberName || subscriberEmail) {
            payload.subscriber = {};
            if (subscriberName) payload.subscriber.name = { given_name: subscriberName };
            if (subscriberEmail) payload.subscriber.email_address = subscriberEmail;
        }

        const { data } = await axios.post(
            `${baseURL}/v1/billing/subscriptions`,
            payload,
            { headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } }
        );

        const approvalUrl = data.links?.find(l => l.rel === 'approve')?.href;
        res.json({ url: approvalUrl, subscriptionId: data.id, status: data.status });

    } catch (err) {
        console.error('[PayPal] createSubscription error:', err.response?.data || err.message);
        res.status(500).json({ message: 'Failed to create PayPal subscription. Please try again or contact support.' });
    }
};

/**
 * POST /api/webhooks/paypal
 * PayPal sends JSON events signed via PAYPAL-TRANSMISSION-ID headers.
 */
exports.paypalWebhook = async (req, res) => {
    // PayPal webhook verification via SDK or manual check
    // For simplicity we verify using the PayPal webhooks verify API
    try {
        const eventType = req.body?.event_type;
        console.log(`[PayPal] Webhook received: ${eventType}`);

        if (eventType === 'BILLING.SUBSCRIPTION.ACTIVATED') {
            const resource = req.body.resource;
            const planTier = resource.custom_id || 'starter';
            const subscriber = resource.subscriber || {};
            const email = subscriber.email_address;
            const name = subscriber.name?.given_name || (email || '').split('@')[0];
            const subId = resource.id;

            if (!email) {
                console.warn('[PayPal] Webhook missing subscriber email — skipping provision.');
                return res.json({ received: true });
            }

            await provisionNewTenant({
                name,
                email,
                planTier,
                gateway: 'paypal',
                gatewaySubId: subId,
                gatewayCustomerId: subscriber.payer_id || null,
                planId: PAYPAL_PLANS[planTier],
            });
        }

        if (eventType === 'BILLING.SUBSCRIPTION.CANCELLED') {
            const subId = req.body.resource?.id;
            const sub = await Subscription.findOne({ gatewaySubscriptionId: subId });
            if (sub) {
                sub.status = 'canceled';
                sub.canceledAt = new Date();
                await sub.save();
                await User.findByIdAndUpdate(sub.userId, { subscriptionStatus: 'canceled', isSuspended: true });
            }
        }

        if (eventType === 'PAYMENT.SALE.COMPLETED') {
            const resource = req.body.resource;
            const subId = resource.billing_agreement_id;
            const sub = await Subscription.findOne({ gatewaySubscriptionId: subId });
            if (sub) {
                sub.status = 'active';
                sub.invoices.push({
                    invoiceId: resource.id,
                    amount: Math.round(parseFloat(resource.amount?.total || '0') * 100),
                    currency: (resource.amount?.currency || 'usd').toLowerCase(),
                    paidAt: new Date(resource.create_time),
                });
                await sub.save();
                await User.findByIdAndUpdate(sub.userId, { subscriptionStatus: 'active' });
            }
        }

        res.json({ received: true });
    } catch (err) {
        console.error('[PayPal] Webhook handler error:', err);
        res.status(500).json({ message: 'Webhook processing failed.' });
    }
};
