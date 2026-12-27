// server/models/tenantModels.js
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  TENANT MODEL FACTORY
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//
//  Problem this solves:
//    Normally, require('../models/CallLog') binds the model to the GLOBAL
//    mongoose connection. In a multi-tenant system every admin needs models
//    bound to THEIR OWN database connection.
//
//  Solution — Model Factory:
//    getModels(tenantDb) accepts a Mongoose Connection object (the one
//    created by getTenantDb() in connectionManager.js) and returns all
//    business-layer models bound to that specific connection.
//
//  Caching behaviour:
//    Mongoose's Connection.model(name, schema) caches compiled models per
//    Connection. The check `tenantDb.models[name]` is implicit — calling
//    tenantDb.model('CallLog', schema) a second time on the same connection
//    returns the already-compiled model without re-compiling the schema.
//    This makes getModels() safe to call on every request with zero overhead
//    after the first call per tenant.
//
//  Schemas vs Models:
//    We import raw Schema objects (not mongoose.model() exports) from each
//    model file so we can bind them to any Connection. The original model
//    files are left unchanged and still work for the root DB if needed.
//
//  Models on the ROOT DB (NOT managed here):
//    - User      → controllers/authController.js, middleware/authMiddleware.js
//    - LoginLog  → controllers/authController.js
//    These stay on mongoose.connection (shared auth database) and are
//    imported directly via require('../models/User') as before.
//
//  Models managed by this factory (tenant-isolated):
//    Agent, Campaign, CallLog, Compliance (2 models), Contact,
//    ContactGroup, DNCContact, InboundCallLog, InboundSetting,
//    Setting, TwilioNumber, VoiceDialerLog
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

'use strict';

const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { encrypt, decrypt, encryptField, decryptField } = require('../utils/encryptionUtil');

// ─────────────────────────────────────────────────────────────────────────────
//  SCHEMA DEFINITIONS
//  These are plain Schema objects — NOT yet compiled into models.
//  Each schema is defined ONCE (module-level singleton) and reused across
//  all tenantDb.model() calls. This is safe because Mongoose compiles a
//  new Model class per Connection, but the schema descriptor is shared.
// ─────────────────────────────────────────────────────────────────────────────

// ── Agent ──────────────────────────────────────────────────────────────────
const agentSchema = new mongoose.Schema({
  firstName:    { type: String, required: [true, 'First name is required'], trim: true },
  lastName:     { type: String, required: [true, 'Last name is required'],  trim: true },
  email: {
    type: String, required: [true, 'Email is required'], unique: true,
    trim: true, lowercase: true, match: [/\S+@\S+\.\S+/, 'Please enter a valid email address'],
  },
  password: {
    type: String, required: [true, 'Password is required'],
    minlength: [6, 'Password must be at least 6 characters long'],
  },
  phone:        { type: String, trim: true, default: '' },
  dob:          { type: Date, default: null },
  addressLine1: { type: String, trim: true, default: '' },
  addressLine2: { type: String, trim: true, default: '' },
  state:        { type: String, trim: true, default: '' },
  country:      { type: String, trim: true, default: '' },
  language:     { type: String, default: 'en-US' },
  dateFormat:   { type: String, default: 'MM/DD/YYYY' },
  createdAt:    { type: Date, default: Date.now },
  updatedAt:    { type: Date, default: Date.now },
  volume:       { type: Number, default: 100, min: 0, max: 100 }, // admin-controlled call volume (0-100)
  isOnCall:     { type: Boolean, default: false },  // true while agent is on an active campaign call
  currentCallSid: { type: String, default: null },  // SID of active call, cleared on completion
  notifications: {
    securityAlerts: {
      unusualActivity:  { type: Boolean, default: true },
      newBrowserSignIn: { type: Boolean, default: false },
    },
    newsUpdates: {
      salesAndNews: { type: Boolean, default: true },
      newFeatures:  { type: Boolean, default: false },
      accountTips:  { type: Boolean, default: true },
    },
  },
}, { timestamps: true });

agentSchema.pre('save', async function (next) {
  if (this.isModified('password')) {
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
  }
  next();
});
agentSchema.pre('findOneAndUpdate', function (next) {
  this.set({ updatedAt: Date.now() });
  next();
});

// ── Campaign ───────────────────────────────────────────────────────────────
const campaignSchema = new mongoose.Schema({
  name:       { type: String, required: [true, 'Campaign name is required'], trim: true, unique: true },
  contactGroup: {
    type: mongoose.Schema.Types.ObjectId, ref: 'ContactGroup',
    required: [true, 'Contact group is required'],
  },
  callerIds: {
    type: [String],
    required: [true, 'At least one Caller ID is required'],
    validate: {
      validator: (v) => Array.isArray(v) && v.length > 0 && v.every(id => /^\+[1-9]\d{1,14}$/.test(id)),
      message: (props) => `${props.value} contains invalid or empty Caller IDs.`,
    },
  },
  assignedAgentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent', default: null },
  callsPerMinute:  { type: Number, required: true, min: 1, max: 60 },
  // How to connect answered calls — 'ivr' plays IVR, 'agent' bridges to an agent directly
  connectMode:      { type: String, enum: ['ivr', 'agent'], default: 'ivr' },
  // When connectMode='agent': 'assigned' = use assignedAgentId, 'any_available' = first free agent
  agentConnectMode: { type: String, enum: ['assigned', 'any_available'], default: 'assigned' },
  pressOneLabel:    { type: String, default: 'our agent' },
  status: {
    type: String,
    enum: ['queued', 'running', 'paused', 'completed', 'failed', 'pending'],
    default: 'queued',
  },
  voicemailUrl:        { type: String, default: null, trim: true },
  pressOneForwardTo: {
    type: String, default: null, trim: true,
    match: [/^\+[1-9]\d{1,14}$/, 'Must be valid E.164'],
  },
  pressTwoForwardTo: {
    type: String, default: null, trim: true,
    match: [/^\+[1-9]\d{1,14}$/, 'Must be valid E.164'],
  },
  // ← tenantId stored on campaign so async worker (no req) can resolve tenant DB
  tenantId: { type: String, required: false, index: true },
  totalContactsInGroup: { type: Number, default: 0 },
  contactsQueued:       { type: Number, default: 0 },
  contactsCalled:       { type: Number, default: 0 },
  contactsAnswered:     { type: Number, default: 0 },
  contactsCompleted:    { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },

  // Agent Simulator AI agent override
  agentSimEnabled: { type: Boolean, default: false },
  agentSimAgentId: { type: String, default: null },
  // [Hydrogen 4] Selectable dialing prefix ('auto' = Contact.countryCode with +1 fallback, or explicit '+1', '+91', etc.)
  defaultCountryCode: { type: String, trim: true, default: 'auto' },
});
campaignSchema.pre('save', function (next) { this.updatedAt = Date.now(); next(); });

// ── CallLog ────────────────────────────────────────────────────────────────
const callLogSchema = new mongoose.Schema({
  campaignId:  { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', default: null, index: true },
  contactId:   { type: mongoose.Schema.Types.ObjectId, ref: 'Contact',  default: null, index: true },
  phoneNumber: {
    type: String, required: true, trim: true,
    match: [/^\+[1-9]\d{1,14}$/, 'Please enter a valid E.164 phone number'],
  },
  agentId:          { type: mongoose.Schema.Types.ObjectId, ref: 'Agent', default: null },
  callSid:          { type: String, unique: true, sparse: true },
  status: {
    type: String,
    enum: ['initiated', 'dialing', 'answered', 'no-answer', 'busy', 'failed', 'completed', 'dnc-blocked', 'compliance-blocked'],
    default: 'initiated',
  },
  createdAt:        { type: Date, default: Date.now },
  to:               { type: String, trim: true },
  from:             { type: String, trim: true },
  callDuration:     { type: Number, default: 0 },
  callRecordingUrl: { type: String, default: null },
  callCost:         { type: Number, default: 0 },
  callType:         { type: String, enum: ['outbound', 'inbound', 'manual'], default: 'outbound' },
  twilioCallDetails:{ type: mongoose.Schema.Types.Mixed, default: {} },
});
callLogSchema.index({ status: 1, createdAt: -1 });
callLogSchema.index({ agentId: 1, createdAt: -1 });
callLogSchema.index({ campaignId: 1, createdAt: -1 });

// ── ComplianceSettings ─────────────────────────────────────────────────────
const complianceSettingsSchema = new mongoose.Schema({
  dailyAttemptsLimit:  { type: Number, default: 50,    min: 0 },
  weeklyAttemptsLimit: { type: Number, default: 250,   min: 0 },
  totalAttemptsLimit:  { type: Number, default: 10000, min: 0 },
  enforceTcpa:         { type: Boolean, default: true },
  enforceFdcpa:        { type: Boolean, default: true },
  callingHours: {
    startTime: { type: String, default: '08:00', match: /^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$/ },
    endTime:   { type: String, default: '21:00', match: /^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$/ },
  },
}, { timestamps: true });

// Note: statics are attached per-connection model in getModels() below.

// ── ComplianceViolation ────────────────────────────────────────────────────
const complianceViolationSchema = new mongoose.Schema({
  timestamp:   { type: Date, default: Date.now },
  phoneNumber: { type: String, required: true },
  type:        { type: String, required: true },
  reason:      { type: String, required: true },
  agentId:     { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  campaignId:  { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign' },
});

// ── Contact ────────────────────────────────────────────────────────────────
const contactSchema = new mongoose.Schema({
  firstName:       { type: String, required: true, trim: true },
  lastName:        { type: String, trim: true },
  mailingAddress:  { type: String, trim: true },
  mailingCity:     { type: String, trim: true },
  mailingState:    { type: String, trim: true },
  mailingZip:      { type: String, trim: true },
  propertyAddress: { type: String, trim: true },
  propertyCity:    { type: String, trim: true },
  propertyState:   { type: String, trim: true },
  propertyZip:     { type: String, trim: true },
  phone1:          { type: String, trim: true },
  phone2:          { type: String, trim: true },
  phone3:          { type: String, trim: true },
  city:            { type: String, trim: true },
  state:           { type: String, trim: true },
  zip:             { type: String, trim: true },
  isDNC:           { type: Boolean, default: false },
  // [Hydrogen 4] Preserves per-contact country prefix while keeping phone1/2/3 cleanly in 10-digit format
  countryCode:     { type: String, trim: true, default: '+1' },
  timeZone:        { type: String, default: 'America/New_York' },
  groups: [{ type: mongoose.Schema.Types.ObjectId, ref: 'ContactGroup' }],
  createdAt:       { type: Date, default: Date.now },
  updatedAt:       { type: Date, default: Date.now },
});
contactSchema.pre('save', function (next) { this.updatedAt = Date.now(); next(); });
contactSchema.index({ createdAt: -1 });
contactSchema.index({ groups: 1 });
contactSchema.index({ firstName: 1 });
contactSchema.index({ lastName: 1 });
contactSchema.index({ phone1: 1 });
contactSchema.index({ phone2: 1 });
contactSchema.index({ phone3: 1 });
contactSchema.index(
  { firstName: 'text', lastName: 'text', mailingAddress: 'text', mailingCity: 'text', mailingState: 'text' },
  { name: 'contact_text_search', weights: { firstName: 10, lastName: 10, mailingCity: 5, mailingState: 3, mailingAddress: 1 } }
);

// ── ContactGroup ───────────────────────────────────────────────────────────
const contactGroupSchema = new mongoose.Schema({
  name:        { type: String, required: true, trim: true },
  description: { type: String, trim: true },
  contacts: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Contact' }],
  createdAt:   { type: Date, default: Date.now },
  updatedAt:   { type: Date, default: Date.now },
});
contactGroupSchema.pre('save', function (next) { this.updatedAt = Date.now(); next(); });

// ── DNCContact ─────────────────────────────────────────────────────────────
const dncContactSchema = new mongoose.Schema({
  name:      { type: String, trim: true, default: '' },
  phone:     { type: String, required: [true, 'Phone number is required'], unique: true, trim: true },
  email:     { type: String, trim: true },
  dateAdded: { type: Date, default: Date.now },
  reason:    { type: String, default: 'Customer Request' },
  source:    { type: String, enum: ['manual', 'auto', 'follow-up', 'import', 'campaign'], default: 'manual' },
});
dncContactSchema.index({ dateAdded: -1 });
dncContactSchema.index({ name: 'text', phone: 'text', email: 'text' });

// ── InboundCallLog ─────────────────────────────────────────────────────────
const inboundCallLogSchema = new mongoose.Schema({
  from:        { type: String, required: true, trim: true },
  to:          { type: String, required: true, trim: true },
  forwardedTo: { type: String, trim: true, default: null },
  callSid:     { type: String, unique: true, sparse: true },
  numberType:  { type: String, enum: ['twilio', 'bulkvs', 'telnyx', 'plivo', 'unknown'], default: 'unknown' },
  status: {
    type: String,
    enum: ['forwarded', 'no-setting', 'inactive', 'failed', 'completed', 'no-answer', 'busy', 'canceled'],
    default: 'forwarded',
  },
  duration: { type: Number, default: 0 },
}, { timestamps: true });
inboundCallLogSchema.index({ createdAt: -1 });
inboundCallLogSchema.index({ to: 1 });

// ── InboundSetting ─────────────────────────────────────────────────────────
const inboundSettingSchema = new mongoose.Schema({
  twilioNumber: {
    type: String, required: [true, 'Twilio number is required'], unique: true, trim: true,
    match: [/^\+[1-9]\d{1,14}$/, 'Must be valid E.164 format'],
  },
  // [Hydrogen 4] Allow empty forwardTo when AI Agent handles the inbound line:
  // forwardTo: {
  //   type: String, required: [true, 'Forward-to number is required'], trim: true,
  //   match: [/^\+[1-9]\d{1,14}$/, 'Must be valid E.164 format'],
  // },
  forwardTo: {
    type: String, trim: true, default: '',
    validate: {
      validator: function (v) {
        return !v || /^\+[1-9]\d{1,14}$/.test(v);
      },
      message: 'Must be valid E.164 format',
    },
  },
  isActive: { type: Boolean, default: true },
  label:    { type: String, trim: true, default: '' },

  // Agent Simulator AI agent override
  agentSimEnabled: { type: Boolean, default: false },
  agentSimAgentId: { type: String, default: null },
}, { timestamps: true });

// ── Setting (Twilio credentials) ───────────────────────────────────────────
const settingSchema = new mongoose.Schema({
  accountSID: {
    type: String, required: [true, 'Account SID is required'], trim: true,
    minlength: [30, 'Account SID too short'], maxlength: [40, 'Account SID too long'],
  },
  authToken:    { type: String, required: [true, 'Auth Token is required'], trim: true },
  byocTrunkSid: { type: String, trim: true, default: null },  // BulkVS BYOC trunk (BC...)
  provider:     { type: String, enum: ['twilio', 'telnyx', 'plivo'], default: 'twilio' },

  // Telnyx credentials (used when provider = 'telnyx')
  telnyxApiKey:       { type: String, trim: true, default: null },
  telnyxConnectionId: { type: String, trim: true, default: null }, // TeXML App / SIP Connection ID from Telnyx portal
  telnyxAppId:        { type: String, trim: true, default: null }, // alias for connectionId

  // Plivo credentials (used when provider = 'plivo')
  plivoAuthId:    { type: String, trim: true, default: null },
  plivoAuthToken: { type: String, trim: true, default: null }, // AES-256-GCM encrypted at rest
  plivoAppId:     { type: String, trim: true, default: null }, // optional Plivo Application ID

  // BulkVS global forwarding fallback
  bulkvsDefaultForwardTo: { type: String, trim: true, default: '' },
  bulkvsDefaultRecording: { type: Boolean, default: false },

  createdAt:    { type: Date, default: Date.Now },
  updatedAt:    { type: Date, default: Date.now },

  // Agent Simulator integration (per-tenant)
  agentSimulator: {
    // [Hydrogen 4] Original: baseUrl: { type: String, default: 'http://localhost:5000' },
    baseUrl:    { type: String, default: 'https://voiceagent.nksny.com' },
    apiKey:     { type: String, default: '' },
    isEnabled:  { type: Boolean, default: false },
    agentLimit: { type: Number, default: 5 },
    smsAutoReplyEnabled: { type: Boolean, default: false },
    smsAgentId:          { type: String, default: '' },
  },

  // [Hydrogen 4] Auto-provisioned Twilio Browser Softphone (WebRTC) credentials per tenant
  twilioApiKeySid:    { type: String, trim: true, default: null },
  twilioApiKeySecret: { type: String, trim: true, default: null },
  twilioTwimlAppSid:  { type: String, trim: true, default: null },
});
settingSchema.pre('save', function (next) {
  if (this.isModified('authToken') && this.authToken) {
    try { this.authToken = encrypt(this.authToken); } catch (e) { return next(new Error('Failed to encrypt Auth Token.')); }
  }
  // [Hydrogen 4] Encrypt Twilio Browser API Key secret, Telnyx API Key, & AgentSim API Key at rest
  if (this.isModified('twilioApiKeySecret') && this.twilioApiKeySecret) {
    try { this.twilioApiKeySecret = encrypt(this.twilioApiKeySecret); } catch (e) { return next(new Error('Failed to encrypt Twilio API Key Secret.')); }
  }
  if (this.isModified('telnyxApiKey') && this.telnyxApiKey) {
    try { this.telnyxApiKey = encryptField(this.telnyxApiKey); } catch (e) { return next(new Error('Failed to encrypt Telnyx API Key.')); }
  }
  if (this.isModified('plivoAuthToken') && this.plivoAuthToken) {
    try { this.plivoAuthToken = encryptField(this.plivoAuthToken); } catch (e) { return next(new Error('Failed to encrypt Plivo Auth Token.')); }
  }
  if (this.agentSimulator?.apiKey && this.isModified('agentSimulator.apiKey')) {
    try { this.agentSimulator.apiKey = encryptField(this.agentSimulator.apiKey); } catch (e) { return next(new Error('Failed to encrypt Agent Simulator API Key.')); }
  }
  this.updatedAt = Date.now();
  next();
});
settingSchema.pre('findOneAndUpdate', function (next) {
  const upd = this.getUpdate() || {};
  const set = upd.$set || upd;
  if (set['agentSimulator.apiKey']) set['agentSimulator.apiKey'] = encryptField(set['agentSimulator.apiKey']);
  if (set.telnyxApiKey) set.telnyxApiKey = encryptField(set.telnyxApiKey);
  if (set.plivoAuthToken) set.plivoAuthToken = encryptField(set.plivoAuthToken);
  next();
});
const hydrateSettingSecrets = (doc) => {
  if (!doc) return;
  if (doc.authToken) {
    try { doc.authToken = decrypt(doc.authToken); } catch { doc.authToken = null; }
  }
  if (doc.twilioApiKeySecret) {
    try { doc.twilioApiKeySecret = decrypt(doc.twilioApiKeySecret); } catch { doc.twilioApiKeySecret = null; }
  }
  if (doc.telnyxApiKey) doc.telnyxApiKey = decryptField(doc.telnyxApiKey);
  if (doc.plivoAuthToken) doc.plivoAuthToken = decryptField(doc.plivoAuthToken);
  if (doc.agentSimulator?.apiKey) doc.agentSimulator.apiKey = decryptField(doc.agentSimulator.apiKey);
};
settingSchema.post('findOne', hydrateSettingSecrets);
settingSchema.post('findOneAndUpdate', hydrateSettingSecrets);
settingSchema.post('find', (docs) => docs.forEach(hydrateSettingSecrets));

// ── TwilioNumber ──────────────────────────────────────────────────────────
const twilioNumberSchema = new mongoose.Schema({
  phoneNumber: {
    type: String, required: [true, 'Phone number is required'], unique: true, trim: true,
    match: [/^\+[1-9]\d{1,14}$/, 'Valid E.164 format required'],
  },
  sid: {
    type: String, required: [true, 'Twilio SID is required'], unique: true, trim: true,
    match: [/^PN[0-9a-fA-F]{32}$/, 'Invalid Twilio Phone Number SID format.'],
  },
  friendlyName:    { type: String, trim: true },
  capabilities: {
    sms:   { type: Boolean, default: false },
    voice: { type: Boolean, default: false },
    mms:   { type: Boolean, default: false },
    fax:   { type: Boolean, default: false },
  },
  assignedTo:      { type: mongoose.Schema.Types.ObjectId, ref: 'Agent', default: null },
  status:          { type: String, enum: ['active', 'inactive', 'pending', 'released'], default: 'active' },
  purchasedAt:     { type: Date, default: Date.now },
  twilioResponse:  { type: mongoose.Schema.Types.Mixed, default: {} },
  forwardTo:       { type: String, trim: true, match: [/^\+[1-9]\d{1,14}$|^$/, 'Valid E.164 or empty'], default: '' },
  enableRecording: { type: Boolean, default: false },
  timeout:         { type: Number, default: 10, min: [1, 'Min 1s'], max: [60, 'Max 60s'] },
  voicemailUrl:    { type: String, trim: true, default: '' },
  updatedAt:       { type: Date, default: Date.now },
});
twilioNumberSchema.pre('save', function (next) { this.updatedAt = Date.now(); next(); });

// ── VoiceDialerLog ─────────────────────────────────────────────────────────
const voiceDialerLogSchema = new mongoose.Schema({
  campaignId:       { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', required: true },
  contactId:        { type: mongoose.Schema.Types.ObjectId, ref: 'Contact',  required: true },
  phoneNumber: {
    type: String, required: true,
    match: [/^\+[1-9]\d{1,14}$/, 'Valid E.164 required'],
  },
  callerId: {
    type: String, required: true,
    match: [/^\+[1-9]\d{1,14}$/, 'Valid E.164 required'],
  },
  status: {
    type: String,
    enum: [
      'queued', 'dialing', 'in-progress', 'answered', 'completed',
      'failed', 'no-answer', 'busy', 'canceled',
      'dnc-blocked', 'compliance-blocked', 'voicemail-left', 'voicemail-no-msg',
    ],
    default: 'queued',
  },
  callSid:           { type: String },
  callDuration:      { type: Number },
  attemptCount:      { type: Number, default: 0 },
  lastAttemptAt:     { type: Date },
  // ── Usage tracking (per tenant, across campaigns) ──────────────────────
  dialCount:         { type: Number, default: 0 },   // total times this number was dialed
  lastDialedAt:      { type: Date,   default: null }, // most recent dial timestamp
  twilioCallDetails: { type: Object },
  createdAt:         { type: Date, default: Date.now },
  updatedAt:         { type: Date, default: Date.now },
});
voiceDialerLogSchema.pre('save', function (next) { this.updatedAt = Date.now(); next(); });
voiceDialerLogSchema.index({ campaignId: 1, status: 1 });
voiceDialerLogSchema.index({ campaignId: 1, contactId: 1, phoneNumber: 1 }, { unique: true });
voiceDialerLogSchema.index({ phoneNumber: 1 });
voiceDialerLogSchema.index({ callSid: 1 }, { sparse: true });
voiceDialerLogSchema.index({ phoneNumber: 1, lastDialedAt: -1 }); // usage tracking queries

// ── FollowUp ───────────────────────────────────────────────────────────────
const followUpSchema = new mongoose.Schema({
  contactId:   { type: mongoose.Schema.Types.ObjectId, ref: 'Contact', required: true, index: true },
  phoneNumber: { type: String, required: true, trim: true },
  agentId:     { type: mongoose.Schema.Types.ObjectId, ref: 'Agent', default: null, index: true },
  campaignId:  { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', default: null },
  callSid:     { type: String, default: null },      // SID of the original call that led to this follow-up
  scheduledAt: { type: Date, required: true, index: true }, // when agent should call next
  status: {
    type: String,
    enum: ['scheduled', 'missed', 'success', 'failed', 'dnc'],
    default: 'scheduled',
    index: true,
  },
  notes:        { type: String, default: '' },
  dontContact:  { type: Boolean, default: false }, // if true + status=failed → auto-DNC
}, { timestamps: true });
followUpSchema.index({ scheduledAt: 1, status: 1 });
followUpSchema.index({ phoneNumber: 1, status: 1 });
followUpSchema.pre('save', function (next) {
  if (this.isModified('notes') && this.notes) this.notes = encryptField(this.notes);
  next();
});
followUpSchema.post('init', function (doc) {
  if (doc?.notes) doc.notes = decryptField(doc.notes);
});
followUpSchema.post('save', function (doc) {
  if (doc?.notes) doc.notes = decryptField(doc.notes);
});
followUpSchema.post('find', (docs) => docs.forEach(d => { if (d?.notes) d.notes = decryptField(d.notes); }));
followUpSchema.post('findOne', (doc) => { if (doc?.notes) doc.notes = decryptField(doc.notes); });

// ── SmsMessage (per-tenant inbound/outbound SMS — text encrypted at rest) ───
const smsMessageSchema = new mongoose.Schema({
  messageSid:  { type: String, unique: true, sparse: true, trim: true },
  from:        { type: String, required: true, trim: true }, // sender (customer or our number)
  to:          { type: String, required: true, trim: true }, // recipient
  body:        { type: String, default: '' },                // AES-256-GCM encrypted at rest
  direction:   { type: String, enum: ['inbound', 'outbound'], default: 'inbound' },
  status:      { type: String, default: 'received', trim: true },
  isRead:      { type: Boolean, default: false },
  numSegments: { type: Number, default: 1 },
  aiGenerated: { type: Boolean, default: false },
}, { timestamps: true });
smsMessageSchema.pre('save', function (next) {
  if (this.isModified('body') && this.body) this.body = encryptField(this.body);
  next();
});
smsMessageSchema.pre('updateOne', function (next) {
  const upd = this.getUpdate() || {};
  if (upd.$setOnInsert?.body) upd.$setOnInsert.body = encryptField(upd.$setOnInsert.body);
  if (upd.$set?.body) upd.$set.body = encryptField(upd.$set.body);
  next();
});
const decryptSmsDoc = (doc) => { if (doc?.body) doc.body = decryptField(doc.body); };
smsMessageSchema.post('init', decryptSmsDoc);
smsMessageSchema.post('save', decryptSmsDoc);
smsMessageSchema.post('findOne', decryptSmsDoc);
smsMessageSchema.post('findOneAndUpdate', decryptSmsDoc);
smsMessageSchema.post('find', (docs) => docs.forEach(decryptSmsDoc));
smsMessageSchema.index({ to: 1, createdAt: -1 });
smsMessageSchema.index({ from: 1, to: 1, createdAt: -1 });
smsMessageSchema.index({ isRead: 1 });

// ── BulkvsNumber (per-tenant BulkVS caller IDs — imported from PDF/CSV) ──────────
const bulkvsNumberSchema = new mongoose.Schema({
  phoneNumber: {
    type: String, required: true, trim: true, unique: true,
    match: [/^\+[1-9]\d{6,14}$/, 'Must be E.164 format e.g. +12025551234'],
  },
  friendlyName:  { type: String, trim: true, default: '' },
  label:         { type: String, trim: true, default: '' },
  status:        { type: String, enum: ['active', 'inactive', 'cooldown'], default: 'active' },
  // Inbound call forwarding
  forwardTo:     { type: String, trim: true, default: '' },  // E.164 number to forward calls to
  voicemailUrl:  { type: String, trim: true, default: '' },  // MP3 URL for voicemail if no answer
  enableRecording: { type: Boolean, default: false },
  // Usage tracking
  dialCount:     { type: Number, default: 0 },
  lastDialedAt:  { type: Date,   default: null },
  importedAt:    { type: Date,   default: Date.now },
}, { timestamps: true });
bulkvsNumberSchema.index({ status: 1 });
bulkvsNumberSchema.index({ dialCount: 1 });
bulkvsNumberSchema.index({ lastDialedAt: -1, status: 1 });

// ── TelnyxNumber (per-tenant Telnyx caller IDs) ────────────────────────────
const telnyxNumberSchema = new mongoose.Schema({
  phoneNumber: {
    type: String, required: true, trim: true, unique: true,
    match: [/^\+[1-9]\d{6,14}$/, 'Must be E.164 format e.g. +12025551234'],
  },
  friendlyName:    { type: String, trim: true, default: '' },
  connectionId:    { type: String, trim: true, default: '' }, // Telnyx connection/app ID
  status:          { type: String, enum: ['active', 'inactive'], default: 'active' },
  forwardTo:       { type: String, trim: true, default: '' },
  enableRecording: { type: Boolean, default: false },
  dialCount:       { type: Number, default: 0 },
  lastDialedAt:    { type: Date, default: null },
  importedAt:      { type: Date, default: Date.now },
}, { timestamps: true });
telnyxNumberSchema.index({ status: 1 });
telnyxNumberSchema.index({ phoneNumber: 1 });

// ── PlivoNumber (per-tenant Plivo caller IDs) ──────────────────────────────
const plivoNumberSchema = new mongoose.Schema({
  phoneNumber: {
    type: String, required: true, trim: true, unique: true,
    match: [/^\+[1-9]\d{6,14}$/, 'Must be E.164 format e.g. +12025551234'],
  },
  friendlyName:    { type: String, trim: true, default: '' },
  appId:           { type: String, trim: true, default: '' }, // optional Plivo Application ID
  status:          { type: String, enum: ['active', 'inactive'], default: 'active' },
  forwardTo:       { type: String, trim: true, default: '' },
  enableRecording: { type: Boolean, default: false },
  smsEnabled:      { type: Boolean, default: true },
  voiceEnabled:    { type: Boolean, default: true },
  dialCount:       { type: Number, default: 0 },
  lastDialedAt:    { type: Date, default: null },
  importedAt:      { type: Date, default: Date.now },
}, { timestamps: true });
plivoNumberSchema.index({ status: 1 });
plivoNumberSchema.index({ phoneNumber: 1 });

// ─────────────────────────────────────────────────────────────────────────────
//  FACTORY FUNCTION
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns all tenant-scoped Mongoose models bound to the provided Connection.
 *
 * Calling this multiple times with the SAME tenantDb connection is safe and
 * cheap — Mongoose caches compiled models per Connection internally.
 *
 * Usage in a controller:
 *   const { Campaign, CallLog, Agent } = getModels(req.tenantDb);
 *   const campaigns = await Campaign.find({ status: 'running' });
 *
 * @param {mongoose.Connection} tenantDb - A tenant-scoped Connection from getTenantDb()
 * @returns {Object} An object containing all tenant model constructors
 */
function getModels(tenantDb) {
  if (!tenantDb) {
    throw new Error(
      'getModels: tenantDb is required. ' +
      'Pass req.tenantDb (set by tenantMiddleware) or call getTenantDb(tenantId) directly.'
    );
  }

  // tenantDb.model(name, schema) returns the cached model if already compiled
  // for this connection, otherwise compiles it once and caches it.
  const Agent              = tenantDb.model('Agent',              agentSchema);
  const BulkvsNumber       = tenantDb.model('BulkvsNumber',       bulkvsNumberSchema);
  const Campaign           = tenantDb.model('Campaign',           campaignSchema);
  const CallLog            = tenantDb.model('CallLog',            callLogSchema);
  const Contact            = tenantDb.model('Contact',            contactSchema);
  const ContactGroup       = tenantDb.model('ContactGroup',       contactGroupSchema);
  const DNCContact         = tenantDb.model('DNCContact',         dncContactSchema);
  const InboundCallLog     = tenantDb.model('InboundCallLog',     inboundCallLogSchema);
  const InboundSetting     = tenantDb.model('InboundSetting',     inboundSettingSchema);
  const Setting            = tenantDb.model('Setting',            settingSchema);
  const SmsMessage         = tenantDb.model('SmsMessage',         smsMessageSchema);
  const TelnyxNumber       = tenantDb.model('TelnyxNumber',       telnyxNumberSchema);
  const PlivoNumber        = tenantDb.model('PlivoNumber',        plivoNumberSchema);
  const TwilioNumber       = tenantDb.model('TwilioNumber',       twilioNumberSchema);
  const VoiceDialerLog     = tenantDb.model('VoiceDialerLog',     voiceDialerLogSchema);
  const FollowUp           = tenantDb.model('FollowUp',           followUpSchema);

  // ComplianceSettings needs its static method attached after model compilation
  const ComplianceSettings = tenantDb.model('ComplianceSettings', complianceSettingsSchema);
  if (!ComplianceSettings.getGlobalSettings) {
    ComplianceSettings.getGlobalSettings = async function () {
      let settings = await this.findOne();
      if (!settings) settings = await this.create({});
      return settings;
    };
  }

  const ComplianceViolation = tenantDb.model('ComplianceViolation', complianceViolationSchema);

  return {
    Agent,
    BulkvsNumber,
    Campaign,
    CallLog,
    ComplianceSettings,
    ComplianceViolation,
    Contact,
    ContactGroup,
    DNCContact,
    FollowUp,
    InboundCallLog,
    InboundSetting,
    Setting,
    SmsMessage,
    TelnyxNumber,
    PlivoNumber,
    TwilioNumber,
    VoiceDialerLog,
  };
}

module.exports = { getModels };
