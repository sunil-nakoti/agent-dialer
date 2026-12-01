// models/GatewayConfig.js
// ─────────────────────────────────────────────────────────────────────────────
//  Root DB — stores Stripe + PayPal gateway configuration.
//  Values are stored here and override .env at runtime when present.
//  API keys are stored encrypted (AES-256-GCM).
// ─────────────────────────────────────────────────────────────────────────────
'use strict';
const mongoose = require('mongoose');
const crypto = require('crypto');

const ALGO = 'aes-256-gcm';
// [Hydrogen 4] Derive fallback key from JWT_SECRET instead of all zeros when ENCRYPTION_KEY is absent
// Original:
// const ENC_KEY = (process.env.ENCRYPTION_KEY || '').slice(0, 64).padEnd(64, '0');
// const KEY_BUF = Buffer.from(ENC_KEY, 'hex').slice(0, 32);
const KEY_BUF = process.env.ENCRYPTION_KEY
    ? Buffer.from(process.env.ENCRYPTION_KEY.slice(0, 64).padEnd(64, '0'), 'hex').slice(0, 32)
    : crypto.createHash('sha256').update(process.env.JWT_SECRET || 'novadial-dev-fallback-key').digest();

function encrypt(text) {
    if (!text) return null;
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(ALGO, KEY_BUF, iv);
    const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${enc.toString('hex')}:${tag.toString('hex')}`;
}

function decrypt(val) {
    if (!val) return null;
    try {
        const [ivHex, encHex, tagHex] = val.split(':');
        const decipher = crypto.createDecipheriv(ALGO, KEY_BUF, Buffer.from(ivHex, 'hex'));
        decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
        return decipher.update(Buffer.from(encHex, 'hex')) + decipher.final('utf8');
    } catch { return null; }
}

const planIdSchema = new mongoose.Schema({
    starter: { type: String, default: '' },
    professional: { type: String, default: '' },
    enterprise: { type: String, default: '' },
}, { _id: false });

const gatewayConfigSchema = new mongoose.Schema({
    provider: { type: String, enum: ['stripe', 'paypal'], required: true, unique: true },

    // All sensitive values stored encrypted
    _secretKey: { type: String, default: null },
    _webhookSecret: { type: String, default: null },
    _clientId: { type: String, default: null },  // PayPal
    _clientSecret: { type: String, default: null },  // PayPal
    publishableKey: { type: String, default: null },  // Stripe pk_ (not sensitive)
    sandboxMode: { type: Boolean, default: true },
    baseUrl: { type: String, default: null },  // PayPal base URL

    planIds: { type: planIdSchema, default: () => ({}) },

    // Connection test cache
    lastTestedAt: { type: Date, default: null },
    lastTestOk: { type: Boolean, default: null },
    lastTestError: { type: String, default: null },

}, { timestamps: true });

// Virtual setters/getters for encryption
gatewayConfigSchema.methods.setSecretKey = function (v) { this._secretKey = encrypt(v); };
gatewayConfigSchema.methods.setWebhookSecret = function (v) { this._webhookSecret = encrypt(v); };
gatewayConfigSchema.methods.setClientId = function (v) { this._clientId = encrypt(v); };
gatewayConfigSchema.methods.setClientSecret = function (v) { this._clientSecret = encrypt(v); };

gatewayConfigSchema.methods.getSecretKey = function () { return decrypt(this._secretKey); };
gatewayConfigSchema.methods.getWebhookSecret = function () { return decrypt(this._webhookSecret); };
gatewayConfigSchema.methods.getClientId = function () { return decrypt(this._clientId); };
gatewayConfigSchema.methods.getClientSecret = function () { return decrypt(this._clientSecret); };

// Safe public representation (masks keys)
gatewayConfigSchema.methods.toPublic = function () {
    const sk = this.getSecretKey();
    const wh = this.getWebhookSecret();
    const ci = this.getClientId();
    const cs = this.getClientSecret();
    return {
        _id: this._id,
        provider: this.provider,
        sandboxMode: this.sandboxMode,
        publishableKey: this.publishableKey || '',
        baseUrl: this.baseUrl || '',
        planIds: this.planIds,
        lastTestedAt: this.lastTestedAt,
        lastTestOk: this.lastTestOk,
        lastTestError: this.lastTestError,
        updatedAt: this.updatedAt,
        // masked values
        secretKey: sk ? `${sk.slice(0, 8)}${'•'.repeat(20)}` : '',
        webhookSecret: wh ? `wh_${'•'.repeat(20)}` : '',
        clientId: ci ? `${ci.slice(0, 8)}${'•'.repeat(20)}` : '',
        clientSecret: cs ? `${'•'.repeat(24)}` : '',
        configured: !!(sk),
    };
};

const GatewayConfig = mongoose.model('GatewayConfig', gatewayConfigSchema);
module.exports = GatewayConfig;
module.exports.encrypt = encrypt;
module.exports.decrypt = decrypt;
