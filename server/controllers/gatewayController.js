// controllers/gatewayController.js
// ─────────────────────────────────────────────────────────────────────────────
//  Super Admin only — manage Stripe/PayPal gateway settings + fetch live data.
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const GatewayConfig = require('../models/GatewayConfig');
const User          = require('../models/User');
const Subscription  = require('../models/Subscription');

// ─── Helper: resolve live credentials ────────────────────────────────────────
// Priority: DB stored keys > .env fallback
async function getStripeClient() {
    const cfg = await GatewayConfig.findOne({ provider: 'stripe' });
    const key = cfg?.getSecretKey() || process.env.STRIPE_SECRET_KEY;
    if (!key || key.includes('REPLACE_ME')) return null;
    return require('stripe')(key);
}

async function getPayPalToken() {
    const cfg = await GatewayConfig.findOne({ provider: 'paypal' });
    const clientId  = cfg?.getClientId()     || process.env.PAYPAL_CLIENT_ID;
    const clientSec = cfg?.getClientSecret() || process.env.PAYPAL_CLIENT_SECRET;
    const baseUrl   = cfg?.baseUrl           || process.env.PAYPAL_BASE_URL || 'https://api-m.sandbox.paypal.com';
    if (!clientId || clientId.includes('REPLACE_ME')) return { token: null, baseUrl };

    const axios = require('axios');
    const { data } = await axios.post(`${baseUrl}/v1/oauth2/token`,
        'grant_type=client_credentials',
        { auth: { username: clientId, password: clientSec }, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );
    return { token: data.access_token, baseUrl };
}

// ── GET /api/super-admin/gateway ─────────────────────────────────────────────
exports.getGatewayConfigs = async (req, res) => {
    try {
        const [stripe, paypal] = await Promise.all([
            GatewayConfig.findOne({ provider: 'stripe' }),
            GatewayConfig.findOne({ provider: 'paypal' }),
        ]);
        res.json({
            stripe: stripe ? stripe.toPublic() : null,
            paypal: paypal ? paypal.toPublic() : null,
        });
    } catch (err) {
        console.error('[Gateway] getConfigs error:', err.message);
        res.status(500).json({ message: 'Failed to load gateway configs.' });
    }
};

// ── PUT /api/super-admin/gateway/:provider ────────────────────────────────────
exports.saveGatewayConfig = async (req, res) => {
    try {
        const { provider } = req.params;
        if (!['stripe', 'paypal'].includes(provider)) {
            return res.status(400).json({ message: 'Invalid provider.' });
        }

        const { secretKey, webhookSecret, publishableKey, clientId, clientSecret,
                sandboxMode, baseUrl, planIds } = req.body;

        let cfg = await GatewayConfig.findOne({ provider });
        if (!cfg) cfg = new GatewayConfig({ provider });

        if (secretKey    && !secretKey.startsWith('•'))    cfg.setSecretKey(secretKey);
        if (webhookSecret && !webhookSecret.startsWith('w')) cfg.setWebhookSecret(webhookSecret);
        if (clientId     && !clientId.startsWith('•'))     cfg.setClientId(clientId);
        if (clientSecret && !clientSecret.startsWith('•')) cfg.setClientSecret(clientSecret);
        if (publishableKey !== undefined) cfg.publishableKey = publishableKey;
        if (sandboxMode    !== undefined) cfg.sandboxMode    = sandboxMode;
        if (baseUrl        !== undefined) cfg.baseUrl        = baseUrl;
        if (planIds        !== undefined) cfg.planIds        = planIds;

        await cfg.save();
        res.json({ message: `${provider} config saved.`, config: cfg.toPublic() });
    } catch (err) {
        console.error('[Gateway] saveConfig error:', err.message);
        res.status(500).json({ message: 'Failed to save gateway config.' });
    }
};

// ── POST /api/super-admin/gateway/:provider/test ─────────────────────────────
exports.testGatewayConnection = async (req, res) => {
    const { provider } = req.params;
    try {
        let ok = false, errorMsg = null;

        if (provider === 'stripe') {
            const stripe = await getStripeClient();
            if (!stripe) throw new Error('Stripe secret key not configured.');
            const account = await stripe.account.retrieve();
            ok = !!account.id;
        } else if (provider === 'paypal') {
            const { token } = await getPayPalToken();
            if (!token) throw new Error('PayPal credentials not configured.');
            ok = true;
        }

        // Cache result
        await GatewayConfig.findOneAndUpdate(
            { provider },
            { lastTestedAt: new Date(), lastTestOk: ok, lastTestError: null },
            { upsert: true }
        );
        res.json({ ok, message: ok ? `${provider} connection successful ✅` : 'Test failed.' });
    } catch (err) {
        await GatewayConfig.findOneAndUpdate(
            { provider },
            { lastTestedAt: new Date(), lastTestOk: false, lastTestError: err.message },
            { upsert: true }
        );
        res.status(400).json({ ok: false, message: err.message });
    }
};

// ── GET /api/super-admin/gateway/transactions ─────────────────────────────────
// Fetches live transactions from Stripe and PayPal + combines with DB invoices.
exports.getTransactions = async (req, res) => {
    try {
        const limit  = Math.min(50, parseInt(req.query.limit || '20', 10));
        const source = req.query.source || 'all'; // all | stripe | paypal | manual

        const results = [];

        // ── Stripe live charges ───────────────────────────────────────────────
        if (source === 'all' || source === 'stripe') {
            try {
                const stripe = await getStripeClient();
                if (stripe) {
                    const charges = await stripe.charges.list({ limit });
                    for (const ch of charges.data) {
                        results.push({
                            id:          ch.id,
                            source:      'stripe',
                            amount:      ch.amount,
                            currency:    ch.currency,
                            status:      ch.status,           // succeeded | failed | pending
                            email:       ch.billing_details?.email || ch.customer || '',
                            description: ch.description || ch.statement_descriptor || '',
                            paidAt:      new Date(ch.created * 1000),
                            receiptUrl:  ch.receipt_url,
                            refunded:    ch.refunded,
                        });
                    }
                }
            } catch (stripeErr) {
                console.warn('[Gateway] Stripe fetch error:', stripeErr.message);
            }
        }

        // ── PayPal live transactions ──────────────────────────────────────────
        if (source === 'all' || source === 'paypal') {
            try {
                const { token, baseUrl } = await getPayPalToken();
                if (token) {
                    const axios = require('axios');
                    const startDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
                    const endDate   = new Date().toISOString();
                    const { data } = await axios.get(
                        `${baseUrl}/v1/reporting/transactions?start_date=${startDate}&end_date=${endDate}&fields=all&page_size=${limit}`,
                        { headers: { Authorization: `Bearer ${token}` } }
                    );
                    for (const tx of (data.transaction_details || [])) {
                        const info = tx.transaction_info;
                        results.push({
                            id:          info.transaction_id,
                            source:      'paypal',
                            amount:      Math.round(parseFloat(info.transaction_amount?.value || 0) * 100),
                            currency:    info.transaction_amount?.currency_code?.toLowerCase() || 'usd',
                            status:      info.transaction_status === 'S' ? 'succeeded' : info.transaction_status === 'D' ? 'failed' : 'pending',
                            email:       tx.payer_info?.email_address || '',
                            description: info.transaction_note || 'PayPal subscription payment',
                            paidAt:      new Date(info.transaction_initiation_date),
                            receiptUrl:  null,
                            refunded:    false,
                        });
                    }
                }
            } catch (ppErr) {
                console.warn('[Gateway] PayPal fetch error:', ppErr.message);
            }
        }

        // ── Manual/DB invoices ────────────────────────────────────────────────
        if (source === 'all' || source === 'manual') {
            const subs = await Subscription.find({ gateway: 'manual' }).populate('userId', 'name email').lean();
            for (const sub of subs) {
                for (const inv of sub.invoices || []) {
                    results.push({
                        id:          inv.invoiceId,
                        source:      'manual',
                        amount:      inv.amount,
                        currency:    inv.currency || 'usd',
                        status:      'succeeded',
                        email:       sub.userId?.email || '',
                        description: `Manual payment — ${sub.userId?.name || ''}`,
                        paidAt:      inv.paidAt,
                        receiptUrl:  inv.hostedUrl || null,
                        refunded:    false,
                    });
                }
            }
        }

        // Sort newest first
        results.sort((a, b) => new Date(b.paidAt) - new Date(a.paidAt));

        // Monthly revenue summary
        const now = new Date();
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
        const thisMonth = results.filter(t => new Date(t.paidAt) >= monthStart && t.status === 'succeeded');
        const monthlyRevenue = thisMonth.reduce((s, t) => s + (t.amount || 0), 0);

        res.json({
            transactions: results.slice(0, limit),
            total:        results.length,
            monthlyRevenue,
            thisMonthCount: thisMonth.length,
        });
    } catch (err) {
        console.error('[Gateway] getTransactions error:', err.message);
        res.status(500).json({ message: 'Failed to load transactions.' });
    }
};

// ── GET /api/super-admin/gateway/tenant/:id/billing ──────────────────────────
// Get full billing detail for a specific tenant (from Stripe/PayPal + DB).
exports.getTenantBilling = async (req, res) => {
    try {
        const user = await User.findOne({ _id: req.params.id, role: 'admin' }).lean();
        if (!user) return res.status(404).json({ message: 'Tenant not found.' });

        const sub = await Subscription.findOne({ userId: user._id }).lean();
        if (!sub) return res.json({ user, subscription: null, liveData: null });

        let liveData = null;

        if (sub.gateway === 'stripe' && sub.gatewaySubscriptionId) {
            try {
                const stripe = await getStripeClient();
                if (stripe) {
                    const stripeSub = await stripe.subscriptions.retrieve(sub.gatewaySubscriptionId);
                    const invoices  = await stripe.invoices.list({ subscription: sub.gatewaySubscriptionId, limit: 10 });
                    liveData = {
                        gateway: 'stripe',
                        status:  stripeSub.status,
                        currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
                        invoices: invoices.data.map(inv => ({
                            id:     inv.id,
                            amount: inv.amount_paid,
                            status: inv.status,
                            paidAt: inv.status_transitions?.paid_at ? new Date(inv.status_transitions.paid_at * 1000) : null,
                            url:    inv.hosted_invoice_url,
                        })),
                    };
                }
            } catch (e) { liveData = { error: e.message }; }
        } else if (sub.gateway === 'paypal' && sub.gatewaySubscriptionId) {
            try {
                const { token, baseUrl } = await getPayPalToken();
                const axios = require('axios');
                const { data } = await axios.get(
                    `${baseUrl}/v1/billing/subscriptions/${sub.gatewaySubscriptionId}`,
                    { headers: { Authorization: `Bearer ${token}` } }
                );
                liveData = {
                    gateway: 'paypal',
                    status:  data.status,
                    currentPeriodEnd: data.billing_info?.next_billing_time,
                    lastPayment: data.billing_info?.last_payment,
                };
            } catch (e) { liveData = { error: e.message }; }
        }

        res.json({ user, subscription: sub, liveData });
    } catch (err) {
        console.error('[Gateway] getTenantBilling error:', err.message);
        res.status(500).json({ message: 'Failed to load tenant billing.' });
    }
};

// ── POST /api/super-admin/gateway/stripe/refund ───────────────────────────────
exports.stripeRefund = async (req, res) => {
    try {
        const { chargeId, amount } = req.body;
        if (!chargeId) return res.status(400).json({ message: 'chargeId required.' });
        const stripe = await getStripeClient();
        if (!stripe) return res.status(503).json({ message: 'Stripe not configured.' });

        const refund = await stripe.refunds.create({ charge: chargeId, ...(amount ? { amount } : {}) });
        res.json({ message: 'Refund issued.', refundId: refund.id, status: refund.status });
    } catch (err) {
        console.error('[Gateway] stripeRefund error:', err.message);
        res.status(500).json({ message: err.message });
    }
};
