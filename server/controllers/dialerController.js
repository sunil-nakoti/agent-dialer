// server/controllers/dialerController.js
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  DIALER CONTROLLER  (Multi-Tenant)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//
//  Key multi-tenant design decisions:
//
//  1. HTTP handlers (createCampaign, getCampaigns, etc.) use req.tenantDb.
//
//  2. Dialer worker (startDialerWorkerForCampaign / processCampaignCalls)
//     runs asynchronously via setInterval — it has NO req object.
//     Solution: the campaignId-to-tenantId mapping is stored in memory in
//     `campaignTenantMap`. When a campaign is started, its tenantId is
//     registered. The worker calls getTenantDb(tenantId) directly.
//
//  3. processContactsInBackground (background job after campaign creation)
//     receives tenantId as a parameter.
//
//  4. Twilio webhook routes (outboundIvr, processOutboundIvr,
//     twilioStatusCallback) resolve tenantId via ?tenantId= query param.
//
//  5. startActiveCampaignWorkersOnBoot is called at app start. It queries
//     ALL tenant databases (via getConnectionHealth()) to find running
//     campaigns and restart their workers. This is the only place we
//     iterate over tenants without a request context.
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

'use strict';

const Twilio = require('twilio');
const moment = require('moment-timezone');
const mongoose = require('mongoose');
const axios = require('axios');
// [Hydrogen 4] Added crypto, fs, path for HMAC webhooks & MP3 validation
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

/**
 * Shared production-safe webhook base URL resolver across outbound, IVR, AMD & manual calls.
 */
const getWebhookBaseUrl = () => {
  const configured = (process.env.TWILIO_WEBHOOK_BASE_URL || process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (configured && !(process.env.NODE_ENV === 'production' && /localhost|127\.0\.0\.1/i.test(configured))) {
    return configured;
  }
  return process.env.NODE_ENV === 'production' ? 'https://novadial.nksny.com' : (configured || 'http://localhost:5053');
};

const { getTenantDb, getConnectionHealth } = require('../db/connectionManager');
const { getModels } = require('../models/tenantModels');
const { getTwilioSettings } = require('../utils/twilioService');
const {
  buildPlivoDialXml,
  buildPlivoGetInputXml,
  buildPlivoPlayHangupXml,
  buildPlivoSpeakHangupXml,
  escapeXml,
} = require('../utils/plivoService');
const { makeCall, fetchCallDetails, updateCall } = require('../utils/callProvider');
const { runAllComplianceChecks } = require('../utils/compliance');
// [Hydrogen 4] Added missing Agent Simulator service import for outbound IVR AI routing (exact Services/ case for Linux)
const agentSimService = require('../Services/agentSimulatorService');
const { sanitizeCountryPrefix, formatForDialing, extractLookupVariants } = require('../utils/phoneNumberUtil'); // [Hydrogen 4] Multi-country dialing prefix helper

// ─── In-memory maps ───────────────────────────────────────────────────────────
// campaignId → intervalId (worker timer)
const activeCampaignWorkers = new Map();
// campaignId → tenantId  (needed by worker which has no req object)
const campaignTenantMap = new Map();

// ─── Discord Webhook ──────────────────────────────────────────────────────────
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;

// ─── Normalise phone numbers ──────────────────────────────────────────────────
// [Hydrogen 4] Original hardcoded +1 for all 10-digit numbers:
// const normalizePhoneNumber = (phone) => {
//   if (!phone) return null;
//   const trimmed = phone.trim().replace(/[^\d+]/g, '');
//   if (/^\d{10}$/.test(trimmed)) return `+1${trimmed}`;
//   if (/^1\d{10}$/.test(trimmed)) return `+${trimmed}`;
//   if (/^\+[1-9]\d{7,14}$/.test(trimmed)) return trimmed;
//   return null;
// };
const normalizePhoneNumber = (phone, campaignPrefix = 'auto', contactCountryCode = null) =>
  formatForDialing(phone, campaignPrefix, contactCountryCode);

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  BACKGROUND CONTACT PROCESSING
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const processContactsInBackground = async (campaignId, contactGroupId, campaignCallerIds, tenantId) => {
  console.log(`[Background] Starting contact processing for Campaign: ${campaignId}, Tenant: ${tenantId}`);

  const tenantDb = getTenantDb(tenantId);
  const { Campaign, Contact, VoiceDialerLog, DNCContact } = getModels(tenantDb);

  try {
    const campaign = await Campaign.findById(campaignId);
    if (!campaign) return console.error(`[Background] Campaign ${campaignId} not found.`);

    const campaignPrefix = campaign.defaultCountryCode || 'auto'; // [Hydrogen 4] Per-campaign prefix (or auto-use contact.countryCode with +1 fallback)
    const BATCH_SIZE = 10000;
    let totalProcessed = 0, totalQueued = 0, totalDNCBlocked = 0, totalInvalidSkipped = 0;
    let callerIdIndex = 0;

    // Preload DNC set once
    const dncDocs = await DNCContact.find({}, { phone: 1 }).lean();
    // [Hydrogen 4] Original used norm.slice(3) assuming +1/+2-digit prefix:
    // const dncSet = new Set(dncDocs.flatMap(({ phone }) => { const norm = normalizePhoneNumber(phone); return norm ? [norm, norm.slice(3)] : []; }));
    const dncSet = new Set(
      dncDocs.flatMap(({ phone }) => extractLookupVariants(phone))
    );

    const totalContactsInGroup = await Contact.countDocuments({ groups: contactGroupId });
    let lastId = null;

    while (true) {
      const query = lastId
        ? { _id: { $gt: lastId }, groups: contactGroupId }
        : { groups: contactGroupId };

      const contactsBatch = await Contact.find(query)
        .sort({ _id: 1 })
        .limit(BATCH_SIZE)
        .select({ _id: 1, phone1: 1, phone2: 1, phone3: 1, countryCode: 1 })
        .lean();

      if (!contactsBatch.length) break;

      lastId = contactsBatch[contactsBatch.length - 1]._id;
      const logsToInsert = [];

      for (const contact of contactsBatch) {
        const uniquePhones = [...new Set([contact.phone1, contact.phone2, contact.phone3].filter(Boolean))];

        for (const phone of uniquePhones) {
          const normalizedPhone = formatForDialing(phone, campaignPrefix, contact.countryCode);
          totalProcessed++;

          if (!normalizedPhone) { totalInvalidSkipped++; continue; }

          // [Hydrogen 4] Original: const isOnDNC = dncSet.has(normalizedPhone) || dncSet.has(normalizedPhone.slice(3));
          const isOnDNC = extractLookupVariants(normalizedPhone).some((v) => dncSet.has(v));
          const status = isOnDNC ? 'dnc-blocked' : 'queued';
          if (isOnDNC) totalDNCBlocked++; else totalQueued++;

          logsToInsert.push({
            campaignId,
            contactId: contact._id,
            phoneNumber: normalizedPhone,
            callerId: campaignCallerIds[callerIdIndex],
            status,
            twilioCallDetails: isOnDNC ? { reason: 'Blocked by DNC list' } : {},
            createdAt: moment().tz('UTC').toDate(),
            updatedAt: moment().tz('UTC').toDate(),
          });

          callerIdIndex = (callerIdIndex + 1) % campaignCallerIds.length;
        }
      }

      if (logsToInsert.length) {
        try {
          await VoiceDialerLog.insertMany(logsToInsert, { ordered: false });
        } catch (err) {
          if (err.code !== 11000 && !err.writeErrors?.every(e => e.code === 11000)) {
            console.error(`[Background] Non-duplicate insert error:`, err.message);
          }
        }
      }

      console.log(`[Background] Batch complete: ${totalProcessed}/${totalContactsInGroup}, Queued=${totalQueued}, DNC=${totalDNCBlocked}, Invalid=${totalInvalidSkipped}`);
    }

    await Campaign.findByIdAndUpdate(campaignId, {
      totalContactsInGroup,
      contactsQueued: totalQueued,
      status: 'queued',
    });

    console.log(`[Background] ✅ Campaign ${campaignId} ready. Queued=${totalQueued}, DNC=${totalDNCBlocked}, Invalid=${totalInvalidSkipped}`);

  } catch (error) {
    console.error(`[Background] ❌ Campaign ${campaignId} processing failed:`, error);
    const { Campaign } = getModels(getTenantDb(tenantId));
    await Campaign.findByIdAndUpdate(campaignId, { status: 'failed', $set: { errorDetails: error.message } });
  }
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  HTTP HANDLERS (use req.tenantDb)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// @route   POST /api/dialer/campaigns
exports.createCampaign = async (req, res) => {
  try {
    const {
      name, contactGroup, callerIds, assignedAgentId,
      callsPerMinute, voicemailUrl, pressOneForwardTo, pressTwoForwardTo,
      pressOneLabel,
      // [Hydrogen 4] Accept AI Agent fields & dialing prefix when creating a campaign
      agentSimEnabled, agentSimAgentId, defaultCountryCode,
    } = req.body;

    if (!name || !contactGroup || !callerIds || !callsPerMinute) {
      return res.status(400).json({ message: 'Missing required fields: name, contactGroup, callerIds, callsPerMinute.' });
    }
    if (!Array.isArray(callerIds) || callerIds.length === 0) {
      return res.status(400).json({ message: 'At least one Caller ID must be provided as an array.' });
    }
    if (callsPerMinute < 1 || callsPerMinute > 60) {
      return res.status(400).json({ message: 'callsPerMinute must be between 1 and 60.' });
    }

    const { Campaign, ContactGroup, TwilioNumber, BulkvsNumber, TelnyxNumber, PlivoNumber, Agent } = getModels(req.tenantDb);
    const tenantId = req.tenantId; // Set by tenantMiddleware

    const group = await ContactGroup.findById(contactGroup);
    if (!group) return res.status(400).json({ message: 'Invalid contact group.' });

    const [existingTwilio, existingBulkvs, existingTelnyx, existingPlivo] = await Promise.all([
      TwilioNumber.find({ phoneNumber: { $in: callerIds } }, 'phoneNumber').lean(),
      BulkvsNumber.find({ phoneNumber: { $in: callerIds } }, 'phoneNumber').lean(),
      TelnyxNumber.find({ phoneNumber: { $in: callerIds } }, 'phoneNumber').lean(),
      PlivoNumber.find({ phoneNumber: { $in: callerIds } }, 'phoneNumber').lean(),
    ]);

    const allValidNumbers = new Set([
      ...existingTwilio.map(n => n.phoneNumber),
      ...existingBulkvs.map(n => n.phoneNumber),
      ...existingTelnyx.map(n => n.phoneNumber),
      ...existingPlivo.map(n => n.phoneNumber),
    ]);

    if (allValidNumbers.size !== callerIds.length) {
      const invalid = callerIds.filter(id => !allValidNumbers.has(id));
      return res.status(400).json({ message: 'One or more Caller IDs are not valid numbers you own.', invalidNumbers: invalid });
    }

    if (assignedAgentId && assignedAgentId !== 'auto') {
      const agent = await Agent.findById(assignedAgentId);
      if (!agent) return res.status(400).json({ message: 'Invalid assigned agent ID.' });
    }

    // Store tenantId ON the campaign so the background worker can resolve the tenant DB
    const campaign = await new Campaign({
      name,
      contactGroup,
      callerIds,
      tenantId,                // ← Critical: needed by async worker
      assignedAgentId: assignedAgentId === 'auto' ? null : assignedAgentId,
      callsPerMinute,
      status: 'pending',
      totalContactsInGroup: 0,
      contactsQueued: 0,
      voicemailUrl: voicemailUrl || null,
      pressOneForwardTo: pressOneForwardTo || null,
      pressTwoForwardTo: pressTwoForwardTo || null,
      pressOneLabel: pressOneLabel || 'our agent',
      // [Hydrogen 4] Persist Agent Simulator fields & country dialing prefix on the Campaign document
      agentSimEnabled: Boolean(agentSimEnabled),
      agentSimAgentId: agentSimEnabled ? (agentSimAgentId || null) : null,
      defaultCountryCode: sanitizeCountryPrefix(defaultCountryCode, 'auto', true),
      createdAt: moment().tz('UTC').toDate(),
      updatedAt: moment().tz('UTC').toDate(),
    }).save();

    // Kick off background contact processing — passes tenantId explicitly
    setTimeout(() => {
      processContactsInBackground(campaign._id, contactGroup, callerIds, tenantId);
    }, 100);

    res.status(201).json({
      message: 'Campaign creation initiated. Contacts are being queued in the background.',
      campaign,
      status: 'processing_contacts',
    });
  } catch (error) {
    console.error('[Dialer] createCampaign error:', error);
    if (error.code === 11000) {
      return res.status(400).json({ message: 'Campaign name already exists. Please choose a different name.' });
    }
    res.status(500).json({ message: 'Server error while creating campaign.', error: error.message });
  }
};

// @route   GET /api/dialer/campaigns
exports.getCampaigns = async (req, res) => {
  try {
    const { Campaign } = getModels(req.tenantDb);
    const { role, _id: userId } = req.user;

    let query = {};
    if (role === 'agent') query.assignedAgentId = userId;

    const campaigns = await Campaign.find(query)
      .populate('contactGroup', 'name')
      .populate('assignedAgentId', 'firstName lastName')
      .sort({ createdAt: -1 });

    res.status(200).json({ message: 'Campaigns retrieved successfully.', campaigns });
  } catch (error) {
    console.error('[Dialer] getCampaigns error:', error);
    res.status(500).json({ message: 'Server error while fetching campaigns.', error: error.message });
  }
};

// @route   PUT /api/dialer/campaigns/:id/status
exports.updateCampaignStatus = async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  if (!['running', 'paused'].includes(status)) {
    return res.status(400).json({ message: 'Invalid campaign status. Must be "running" or "paused".' });
  }

  try {
    const { Campaign } = getModels(req.tenantDb);
    const campaign = await Campaign.findById(id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found.' });

    if (['completed', 'failed'].includes(campaign.status)) {
      return res.status(400).json({ message: `Campaign is already ${campaign.status} and cannot be modified.` });
    }

    campaign.status = status;
    await campaign.save();

    const tenantId = req.tenantId;

    if (status === 'running') {
      startDialerWorkerForCampaign(campaign._id.toString(), tenantId);
      res.status(200).json({ message: `Campaign '${campaign.name}' started.`, campaign });
    } else {
      stopDialerWorkerForCampaign(campaign._id.toString());
      res.status(200).json({ message: `Campaign '${campaign.name}' paused.`, campaign });
    }
  } catch (error) {
    console.error('[Dialer] updateCampaignStatus error:', error);
    res.status(500).json({ message: 'Server error updating campaign status.', error: error.message });
  }
};

// @route   DELETE /api/dialer/campaigns/:id
exports.deleteCampaign = async (req, res) => {
  const { id } = req.params;

  try {
    const { Campaign, VoiceDialerLog } = getModels(req.tenantDb);

    const campaign = await Campaign.findByIdAndDelete(id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found.' });

    stopDialerWorkerForCampaign(id);
    await VoiceDialerLog.deleteMany({ campaignId: id });

    res.status(200).json({ message: 'Campaign and its logs deleted successfully.' });
  } catch (error) {
    console.error('[Dialer] deleteCampaign error:', error);
    res.status(500).json({ message: 'Server error deleting campaign.', error: error.message });
  }
};

// @route   GET /api/dialer/campaigns/:campaignId/logs
exports.getVoiceDialerLogsForCampaign = async (req, res) => {
  const { campaignId } = req.params;
  const { page = 1, pageSize = 10, searchQuery = '' } = req.query;

  const limit = parseInt(pageSize, 10);
  const skip = (parseInt(page, 10) - 1) * limit;

  if (!campaignId || !mongoose.Types.ObjectId.isValid(campaignId)) {
    return res.status(400).json({ message: 'Invalid campaign ID.' });
  }

  try {
    const { Campaign, VoiceDialerLog } = getModels(req.tenantDb);

    const campaign = await Campaign.findById(campaignId);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found.' });

    let matchQuery = { campaignId: new mongoose.Types.ObjectId(campaignId) };

    if (searchQuery) {
      matchQuery.$or = [
        { phoneNumber: new RegExp(searchQuery, 'i') },
        { status: new RegExp(searchQuery, 'i') },
        { 'twilioCallDetails.error': new RegExp(searchQuery, 'i') },
        { 'twilioCallDetails.reason': new RegExp(searchQuery, 'i') },
      ];
    }

    const pipeline = [
      { $match: matchQuery },
      { $addFields: { sortOrder: { $cond: { if: { $eq: ['$status', 'queued'] }, then: 1, else: 0 } } } },
      { $sort: { sortOrder: 1, createdAt: -1 } },
      {
        $facet: {
          metadata: [{ $count: 'totalEntries' }],
          data: [
            { $skip: skip },
            { $limit: limit },
            { $lookup: { from: 'contacts', localField: 'contactId', foreignField: '_id', as: 'contactInfo' } },
            { $unwind: { path: '$contactInfo', preserveNullAndEmptyArrays: true } },
            {
              $project: {
                _id: 1, campaignId: 1, phoneNumber: 1, callerId: 1, status: 1,
                callSid: 1, twilioCallDetails: 1, attemptCount: 1, createdAt: 1, updatedAt: 1,
                contactId: {
                  _id: '$contactInfo._id', firstName: '$contactInfo.firstName',
                  lastName: '$contactInfo.lastName', phone1: '$contactInfo.phone1',
                  phone2: '$contactInfo.phone2', phone3: '$contactInfo.phone3',
                },
              },
            },
          ],
        },
      },
    ];

    const result = await VoiceDialerLog.aggregate(pipeline);
    const logs = result[0].data;
    const totalEntries = result[0].metadata.length > 0 ? result[0].metadata[0].totalEntries : 0;

    res.status(200).json({
      message: `Voice Dialer Logs for Campaign ${campaign.name} retrieved successfully.`,
      voiceDialerLogs: logs,
      totalEntries,
      totalPages: Math.ceil(totalEntries / limit),
      currentPage: parseInt(page, 10),
      pageSize: limit,
    });
  } catch (error) {
    console.error('[Dialer] getVoiceDialerLogsForCampaign error:', error);
    res.status(500).json({ message: 'Server error while fetching voice dialer logs.', error: error.message });
  }
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  TWILIO WEBHOOKS  (public — resolve tenant via ?tenantId= query param)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// @route   GET /api/dialer/outbound-ivr  (Twilio GET webhook)
exports.outboundIvr = async (req, res) => {
  const voiceResponse = new Twilio.twiml.VoiceResponse();
  const isPlivoReq = Boolean(req.body?.CallUUID || req.query?.provider === 'plivo');

  const rawCustomer = (req.query.customerPhoneNumber || req.body?.To || '').trim();
  const rawCallerId = (req.query.twilioCallerId || req.body?.From || '').trim();
  const customerPhoneNumber = encodeURIComponent(rawCustomer);
  const twilioCallerId = encodeURIComponent(rawCallerId);
  const campaignId = (req.query.campaignId || '').trim();
  const contactId = (req.query.contactId || '').trim();
  const tenantId = (req.query.tenantId || '').trim();
  const callSid = req.body?.CallSid || req.body?.CallUUID || '';

  const decodedPhone = decodeURIComponent(customerPhoneNumber);
  const baseUrl = getWebhookBaseUrl();

  // Resolve tenant if available (for contact name lookup)
  let firstName = 'customer';
  let voicemailUrl = null;
  let pressOneLabel = 'our agent';

  if (tenantId) {
    try {
      const tenantDb = getTenantDb(tenantId);
      const { Contact, Campaign } = getModels(tenantDb);

      const phoneVariants = extractLookupVariants(decodedPhone);
      if (phoneVariants.length) {
        const contact = await Contact.findOne({
          $or: [
            { phone1: { $in: phoneVariants } },
            { phone2: { $in: phoneVariants } },
            { phone3: { $in: phoneVariants } },
          ],
        }).select('firstName');
        if (contact?.firstName) firstName = contact.firstName;
      }

      if (campaignId) {
        const campaign = await Campaign.findById(campaignId).select('voicemailUrl pressOneLabel connectMode agentConnectMode assignedAgentId agentSimEnabled agentSimAgentId').lean();
        if (campaign) {
          voicemailUrl = campaign.voicemailUrl;
          pressOneLabel = campaign.pressOneLabel || 'our agent';

          // === Agent Simulator AI override (takes priority) ===
          if (campaign.agentSimEnabled && campaign.agentSimAgentId) {
            try {
              const tenantDbForAI = getTenantDb(tenantId);
              const cfg = await agentSimService.getAgentSimulatorConfig(tenantDbForAI);
              if (cfg) {
                console.log(`[IVR] AI Agent routing (${isPlivoReq ? 'Plivo' : 'Twilio'}): agentId=` + campaign.agentSimAgentId);
                if (isPlivoReq) {
                  const turnData = await agentSimService.requestAiVoiceTurn({
                    tenantDb: tenantDbForAI,
                    callSid,
                    agentId: campaign.agentSimAgentId,
                    campaignId,
                    from: rawCustomer,
                    to: rawCallerId,
                    isOpening: true,
                  });
                  const aiActionUrl = `${baseUrl}/api/dialer/plivo-ai-turn?tenantId=${encodeURIComponent(tenantId)}&agentId=${encodeURIComponent(campaign.agentSimAgentId)}&campaignId=${encodeURIComponent(campaignId)}&from=${encodeURIComponent(rawCustomer)}&to=${encodeURIComponent(rawCallerId)}`;
                  const recCbUrl = `${baseUrl}/api/dialer/recording-status-callback?tenantId=${encodeURIComponent(tenantId)}`;
                  res.type('text/xml');
                  return res.send(buildPlivoGetInputXml({
                    actionUrl: aiActionUrl,
                    inputType: 'speech',
                    speakText: turnData?.sayText || 'Hello, how can I help you today?',
                    voice: turnData?.voice || 'Polly.Joanna-Neural',
                    executionTimeout: 12,
                    speechEndTimeout: 2,
                    speechModel: 'phone_call',
                    recordCallbackUrl: recCbUrl,
                    fallbackText: "I didn't hear anything. Thank you, goodbye.",
                  }));
                }

                const aiResp = new Twilio.twiml.VoiceResponse();
                aiResp.redirect(agentSimService.buildSignedAiWebhookUrl({
                  cfg,
                  routePath: '/api/twilio/outbound-answered',
                  params: {
                    agentId: campaign.agentSimAgentId,
                    campaignId,
                    from: req.query.customerPhoneNumber || '',
                    to: req.query.twilioCallerId || '',
                  },
                }));
                res.type('text/xml');
                return res.send(aiResp.toString());
              }
              res.type('text/xml');
              if (isPlivoReq) return res.send(buildPlivoSpeakHangupXml('Our AI voice service is currently offline. Please expect a follow up shortly. Goodbye.'));
              const unconfiguredResp = new Twilio.twiml.VoiceResponse();
              unconfiguredResp.say({ voice: 'Polly.Amy' }, 'Our AI voice service is currently offline. Please expect a follow up shortly. Goodbye.');
              unconfiguredResp.hangup();
              return res.send(unconfiguredResp.toString());
            } catch (aiErr) {
              console.error('[IVR] Agent Simulator routing error:', aiErr.message);
              res.type('text/xml');
              if (isPlivoReq) return res.send(buildPlivoSpeakHangupXml('We are unable to connect our AI representative right now. Please try again later. Goodbye.'));
              const errResp = new Twilio.twiml.VoiceResponse();
              errResp.say({ voice: 'Polly.Amy' }, 'We are unable to connect our AI representative right now. Please try again later. Goodbye.');
              errResp.hangup();
              return res.send(errResp.toString());
            }
          }
          // === End Agent Simulator AI override ===

          if (campaign.connectMode !== 'ivr') {
            const { Agent } = getModels(tenantDb);
            let agentPhone = null;

            if (campaign.agentConnectMode === 'assigned' && campaign.assignedAgentId) {
              const agent = await Agent.findById(campaign.assignedAgentId).select('phone isOnCall').lean();
              if (agent && agent.phone && !agent.isOnCall) agentPhone = agent.phone;
            } else if (campaign.agentConnectMode === 'any_available') {
              const freeAgent = await Agent.findOne({ isOnCall: false }).select('phone').lean();
              if (freeAgent?.phone) agentPhone = freeAgent.phone;
            }

            if (agentPhone) {
              res.type('text/xml');
              if (isPlivoReq) {
                return res.send(buildPlivoDialXml({ callerId: decodeURIComponent(twilioCallerId), number: agentPhone, timeout: 30 }));
              }
              const connectResp = new Twilio.twiml.VoiceResponse();
              const dial = connectResp.dial({ callerId: decodeURIComponent(twilioCallerId), timeout: 30 });
              dial.number(agentPhone);
              return res.send(connectResp.toString());
            }
            res.type('text/xml');
            if (isPlivoReq) return res.send(buildPlivoSpeakHangupXml('All agents are currently busy. Please expect a call back shortly.'));
            const busyResp = new Twilio.twiml.VoiceResponse();
            busyResp.say({ voice: 'Polly.Amy' }, 'All agents are currently busy. Please expect a call back shortly.');
            busyResp.hangup();
            return res.send(busyResp.toString());
          }
        }
      }
    } catch (e) {
      console.error('[IVR] Error resolving tenant context:', e.message);
    }
  }

  const actionUrl = `${baseUrl}/api/dialer/process-outbound-ivr` +
    `?customerPhoneNumber=${customerPhoneNumber}` +
    `&twilioCallerId=${twilioCallerId}` +
    `&campaignId=${encodeURIComponent(campaignId)}` +
    `&contactId=${encodeURIComponent(contactId)}` +
    `&tenantId=${encodeURIComponent(tenantId)}` +
    `&firstName=${encodeURIComponent(firstName)}` +
    (isPlivoReq ? '&provider=plivo' : '');

  let resolvedPlayUrl = '';
  if (voicemailUrl) {
    const filename = voicemailUrl.startsWith('http')
      ? (() => { try { return new URL(voicemailUrl).pathname; } catch { return voicemailUrl; } })()
      : voicemailUrl;
    const filenameOnly = path.basename(filename || '');
    const isLocalPlay = !voicemailUrl.startsWith('http') || voicemailUrl.includes('/api/upload/play/') || voicemailUrl.includes('/uploads/voicemails/');
    const localFilePath = path.join(__dirname, '../uploads/voicemails', filenameOnly);
    if (isLocalPlay && filenameOnly && fs.existsSync(localFilePath)) {
      resolvedPlayUrl = `${baseUrl}/api/upload/play/${encodeURIComponent(filenameOnly)}`;
    } else if (!isLocalPlay && /^https?:\/\//i.test(voicemailUrl)) {
      resolvedPlayUrl = voicemailUrl;
    } else {
      console.warn(`[IVR] Voicemail audio file missing (${filenameOnly}); falling back to TTS prompt.`);
    }
  }

  if (isPlivoReq) {
    res.type('text/xml');
    return res.send(buildPlivoGetInputXml({
      actionUrl,
      inputType: 'dtmf',
      numDigits: 1,
      playUrl: resolvedPlayUrl,
      speakText: resolvedPlayUrl
        ? `Press 1 to reach ${pressOneLabel}.`
        : `Hi ${firstName}, press 1 to reach ${pressOneLabel}.`,
      executionTimeout: 15,
      fallbackText: "We didn't receive any input. Goodbye.",
    }));
  }

  const gather = voiceResponse.gather({ numDigits: 1, action: actionUrl, method: 'POST', timeout: 15 });

  if (resolvedPlayUrl) {
    gather.play(resolvedPlayUrl);
    gather.say({ voice: 'Polly.Amy' }, `Press 1 to reach ${pressOneLabel}.`);
  } else {
    gather.say({ voice: 'Polly.Amy' }, `Hi ${firstName}, press 1 to reach ${pressOneLabel}.`);
  }

  voiceResponse.say({ voice: 'Polly.Amy' }, "We didn't receive any input. Goodbye.");
  voiceResponse.hangup();

  res.type('text/xml');
  res.send(voiceResponse.toString());
};

// @route   POST /api/dialer/process-outbound-ivr
exports.processOutboundIvr = async (req, res) => {
  const voiceResponse = new Twilio.twiml.VoiceResponse();
  const isPlivoReq = Boolean(req.body?.CallUUID || req.query?.provider === 'plivo');
  const digit = req.body?.Digits || req.query?.Digits;
  const callSid = req.body?.CallSid || req.body?.CallUUID;
  const { twilioCallerId, campaignId, tenantId } = req.query;

  let pressOneForwardTo = null;

  if (tenantId && campaignId) {
    try {
      const tenantDb = getTenantDb(tenantId);
      const { Campaign, CallLog, VoiceDialerLog } = getModels(tenantDb);

      const campaign = await Campaign.findById(campaignId).select('pressOneForwardTo').lean();
      if (campaign) {
        pressOneForwardTo = campaign.pressOneForwardTo;
      }

      const statusUpdate = ['1', '2'].includes(digit) ? 'answered' : null;
      if (statusUpdate && callSid) {
        await Promise.all([
          CallLog.findOneAndUpdate({ callSid }, { status: statusUpdate }),
          VoiceDialerLog.findOneAndUpdate({ callSid }, { status: statusUpdate }),
        ]).catch(err => console.error('[IVR] Log update error:', err.message));
      }
    } catch (e) {
      console.error('[IVR] processOutboundIvr tenant resolution error:', e.message);
    }
  }

  if (digit === '1') {
    if (!pressOneForwardTo) {
      res.type('text/xml');
      if (isPlivoReq) return res.send(buildPlivoSpeakHangupXml('Sorry, this option is not available. Goodbye.'));
      voiceResponse.say({ voice: 'Polly.Amy' }, 'Sorry, this option is not available. Goodbye.');
      voiceResponse.hangup();
      return res.send(voiceResponse.toString());
    }
    res.type('text/xml');
    if (isPlivoReq) {
      return res.send(buildPlivoDialXml({ callerId: decodeURIComponent(twilioCallerId || ''), number: pressOneForwardTo }));
    }
    const dial = voiceResponse.dial({ callerId: decodeURIComponent(twilioCallerId || '') });
    dial.number(pressOneForwardTo);
    return res.send(voiceResponse.toString());
  }

  res.type('text/xml');
  if (isPlivoReq) return res.send(buildPlivoSpeakHangupXml('Thank you. Goodbye.'));
  voiceResponse.say({ voice: 'Polly.Amy' }, 'Thank you. Goodbye.');
  voiceResponse.hangup();
  res.send(voiceResponse.toString());
};

// @route   POST /api/dialer/plivo-ai-turn
// Multi-turn Plivo <GetInput inputType="speech"> webhook powered by VoiceAgent AI
exports.plivoAiTurn = async (req, res) => {
  const speechText = (req.body?.Speech || req.query?.Speech || '').trim();
  const callSid = req.body?.CallUUID || req.body?.CallSid || '';
  const { tenantId, agentId, campaignId = '', from = '', to = '' } = req.query;
  const baseUrl = getWebhookBaseUrl();
  res.type('text/xml');

  if (!tenantId || !agentId) {
    return res.send(buildPlivoSpeakHangupXml('Thank you for your time. Goodbye.'));
  }

  try {
    const tenantDb = getTenantDb(tenantId);
    if (!speechText) {
      const retryUrl = `${baseUrl}/api/dialer/plivo-ai-turn?tenantId=${encodeURIComponent(tenantId)}&agentId=${encodeURIComponent(agentId)}&campaignId=${encodeURIComponent(campaignId)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
      return res.send(buildPlivoGetInputXml({
        actionUrl: retryUrl,
        inputType: 'speech',
        speakText: "I didn't quite catch that. Could you please repeat?",
        executionTimeout: 10,
        speechEndTimeout: 2,
        speechModel: 'phone_call',
        fallbackText: 'Thank you for calling. Goodbye.',
      }));
    }

    const turnData = await agentSimService.requestAiVoiceTurn({
      tenantDb,
      callSid,
      agentId,
      campaignId,
      from,
      to,
      speechText,
    });

    if (turnData?.intent === 'transfer' && turnData?.transferNumber) {
      return res.send(buildPlivoDialXml({
        callerId: to || '',
        number: turnData.transferNumber,
        introText: turnData.sayText || 'Connecting you with a specialist now.',
        voice: turnData.voice || 'Polly.Joanna-Neural',
      }));
    }

    if (turnData?.intent === 'end') {
      return res.send(buildPlivoSpeakHangupXml(
        turnData.sayText || 'Thank you for your time. Goodbye.',
        turnData.voice || 'Polly.Joanna-Neural'
      ));
    }

    const nextUrl = `${baseUrl}/api/dialer/plivo-ai-turn?tenantId=${encodeURIComponent(tenantId)}&agentId=${encodeURIComponent(agentId)}&campaignId=${encodeURIComponent(campaignId)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    return res.send(buildPlivoGetInputXml({
      actionUrl: nextUrl,
      inputType: 'speech',
      speakText: turnData?.sayText || 'Could you please confirm that for me?',
      voice: turnData?.voice || 'Polly.Joanna-Neural',
      executionTimeout: 12,
      speechEndTimeout: 2,
      speechModel: 'phone_call',
      fallbackText: 'Thank you for your time. Goodbye.',
    }));
  } catch (err) {
    console.error('[PlivoAI] Turn error:', err.message);
    return res.send(buildPlivoSpeakHangupXml('Thank you for your time. A team member will follow up with you shortly. Goodbye.'));
  }
};

// @route   GET/POST /api/dialer/plivo-voicemail-xml
exports.plivoVoicemailXml = (req, res) => {
  const url = String(req.query.url || '').trim();
  res.type('text/xml');
  if (!url) return res.send('<Response><Hangup/></Response>');
  return res.send(buildPlivoPlayHangupXml(url));
};

// @route   POST /api/dialer/twilio-status-callback  (Twilio + Plivo hangup/status)
exports.twilioStatusCallback = async (req, res) => {
  const CallSid = req.body.CallSid || req.body.CallUUID;
  const rawStatus = String(req.body.CallStatus || req.body.DialBLegStatus || '').toLowerCase();
  const CallStatus = rawStatus === 'cancel' ? 'canceled' : rawStatus;
  const CallDuration = req.body.CallDuration ?? req.body.Duration ?? req.body.BillDuration;
  const To = req.body.To;
  const From = req.body.From;
  const RecordingUrl = req.body.RecordingUrl || req.body.RecordUrl;
  const tenantId = req.query.tenantId;

  console.log(`[StatusCB] SID=${CallSid}, Status=${CallStatus}, Duration=${CallDuration}, Tenant=${tenantId}`);

  if (!tenantId) {
    console.warn('[StatusCB] No tenantId — cannot update logs.');
    return res.status(200).send('<Response/>');
  }

  try {
    const tenantDb = getTenantDb(tenantId);
    const { Campaign, VoiceDialerLog, CallLog, Agent } = getModels(tenantDb);

    // [Hydrogen 4] Support parentCallSid / callLogId lookup for Browser & Bridge manual calls
    const lookupSid = req.query.parentCallSid || CallSid;
    const [logEntry, callLog] = await Promise.all([
      VoiceDialerLog.findOne({ callSid: lookupSid }),
      req.query.callLogId
        ? CallLog.findById(req.query.callLogId)
        : CallLog.findOne({ callSid: lookupSid }),
    ]);

    // ── Update agent isOnCall flag for agent-connect campaigns ──────────────
    if (logEntry?.agentId || callLog?.agentId) {
      const agentId = logEntry?.agentId || callLog?.agentId;
      const terminalStates = ['completed', 'failed', 'no-answer', 'busy', 'canceled'];
      if (CallStatus === 'in-progress') {
        await Agent.findByIdAndUpdate(agentId, { isOnCall: true, currentCallSid: CallSid }).catch(() => { });
      } else if (terminalStates.includes(CallStatus)) {
        await Agent.findByIdAndUpdate(agentId, { isOnCall: false, currentCallSid: null }).catch(() => { });
      }
    }


    if (!logEntry && !callLog) {
      return res.status(200).send('<Response/>');
    }

    const prevVoiceStatus = logEntry?.status || null;
    const prevCallStatus = callLog?.status || null;

    let newVoiceStatus = CallStatus;
    let newCallStatus = CallStatus;
    const isManualCall = callLog?.callType === 'manual';
    const rawError = req.body.ErrorMessage || req.body.error || (req.body.ErrorCode ? `Twilio Error ${req.body.ErrorCode}` : undefined);
    const mergedDetails = {
      ...req.body,
      ...(rawError ? { error: rawError } : {}),
    };

    const updateCallLog = {
      status: newCallStatus === 'in-progress' ? 'answered' : newCallStatus,
      ...(isManualCall && callLog?.to ? {} : { to: To }),
      from: isManualCall && callLog?.from ? callLog.from : From,
      callType: isManualCall ? 'manual' : 'outbound',
      ...(CallDuration && { callDuration: parseInt(CallDuration, 10) }),
      ...(RecordingUrl && { callRecordingUrl: RecordingUrl }),
      twilioCallDetails: mergedDetails,
    };
    const updateVoiceLog = {
      status: newVoiceStatus,
      ...(CallDuration && { callDuration: parseInt(CallDuration, 10) }),
      twilioCallDetails: mergedDetails,
    };

    let incrementCompleted = false;

    switch (CallStatus) {
      case 'in-progress':
      case 'answered':
        if (logEntry && !['answered', 'in-progress'].includes(prevVoiceStatus)) {
          await Campaign.findByIdAndUpdate(logEntry.campaignId, { $inc: { contactsAnswered: 1 } });
        }
        break;
      case 'completed': {
        const hadDuration = parseInt(CallDuration || '0', 10) > 0;
        const wasAnswered =
          hadDuration ||
          ['answered', 'in-progress', 'completed'].includes(prevVoiceStatus) ||
          ['answered', 'in-progress', 'completed'].includes(prevCallStatus);
        if (!wasAnswered) {
          updateVoiceLog.status = 'no-answer';
          updateCallLog.status = 'no-answer';
        } else {
          updateVoiceLog.status = 'completed';
          updateCallLog.status = 'completed';
        }
        incrementCompleted = true;
        break;
      }
      case 'failed':
      case 'no-answer':
      case 'busy':
      case 'canceled':
        incrementCompleted = true;
        break;
    }

    // Fetch call cost and duration on completion
    if (CallStatus === 'completed' && CallSid) {
      try {
        const details = await fetchCallDetails(tenantDb, CallSid);
        if (details) {
          if (details.price) updateCallLog.callCost = details.price;
          if (details.duration !== null && details.duration !== undefined) {
            updateCallLog.callDuration = details.duration;
            updateVoiceLog.callDuration = details.duration;
            if (details.duration > 0 && updateVoiceLog.status === 'no-answer') {
              updateVoiceLog.status = 'completed';
              updateCallLog.status = 'completed';
            }
          }
          if (details.direction?.includes('inbound')) updateCallLog.callType = 'inbound';
        }
      } catch (err) {
        console.warn('[StatusCB] Failed to fetch call details:', err.message);
      }
    }

    // Apply updates independently so one schema failure never blocks the other
    const saves = [];
    if (logEntry) saves.push((Object.assign(logEntry, updateVoiceLog), logEntry.save().catch(e => console.error('[StatusCB] VoiceDialerLog save failed:', e.message))));
    if (callLog) saves.push((Object.assign(callLog, updateCallLog), callLog.save().catch(e => console.error('[StatusCB] CallLog save failed:', e.message))));
    await Promise.all(saves);

    const terminalStates = ['completed', 'failed', 'no-answer', 'busy', 'canceled', 'voicemail-left', 'voicemail-no-msg'];
    if (incrementCompleted && logEntry && !terminalStates.includes(prevVoiceStatus)) {
      await Campaign.findByIdAndUpdate(logEntry.campaignId, { $inc: { contactsCompleted: 1 } });
    }

    // Sync final state back to VoiceAgent if call has terminated
    if (terminalStates.includes(updateVoiceLog.status || CallStatus) && CallSid) {
      agentSimService.notifyDialerCallEnded({
        tenantDb,
        callSid: CallSid,
        status: updateVoiceLog.status || CallStatus,
        duration: updateCallLog.callDuration || 0,
        campaignId: logEntry?.campaignId?.toString(),
      }).catch(() => {});
    }

    // Check if campaign is complete
    if (logEntry?.campaignId) {
      const campaign = await Campaign.findById(logEntry.campaignId);
      if (campaign?.status === 'running') {
        const activeOrQueued = await VoiceDialerLog.countDocuments({
          campaignId: campaign._id,
          status: { $in: ['queued', 'dialing', 'in-progress'] },
        });
        if (activeOrQueued === 0) {
          await Campaign.findOneAndUpdate({ _id: campaign._id, status: 'running' }, { $set: { status: 'completed' } });
          stopDialerWorkerForCampaign(campaign._id.toString());
          console.log(`[StatusCB] Campaign ${campaign.name} completed.`);
        }
      }
    }

    res.status(200).send('<Response/>');
  } catch (error) {
    console.error(`[StatusCB] Error for CallSid ${CallSid}:`, error);
    res.status(500).send('<Response/>');
  }
};

// @route   POST /api/dialer/recording-status-callback
exports.recordingStatusCallback = async (req, res) => {
  const CallSid = req.body.CallSid || req.body.CallUUID;
  const RecordingUrl = req.body.RecordingUrl || req.body.RecordUrl || req.body.recording_url;
  const RecordingDuration = req.body.RecordingDuration || req.body.RecordDuration;
  const tenantId = req.query.tenantId;

  console.log(`[RecordingCB] SID=${CallSid}, Duration=${RecordingDuration}, URL=${RecordingUrl}, Tenant=${tenantId}`);

  if (!tenantId) return res.status(200).send('<Response/>');

  try {
    const tenantDb = getTenantDb(tenantId);
    const { CallLog } = getModels(tenantDb);

    if (RecordingUrl) {
      const normalizedRecUrl = /\.mp3(\?|$)/i.test(String(RecordingUrl)) ? String(RecordingUrl) : `${RecordingUrl}.mp3`;
      const recFilter = req.query.callLogId
        ? { $or: [{ callSid: CallSid }, { _id: req.query.callLogId }] }
        : { callSid: CallSid };
      await CallLog.findOneAndUpdate(
        recFilter,
        { callRecordingUrl: normalizedRecUrl }
      );
    }
  } catch (err) {
    console.error('[RecordingCB] Error:', err.message);
  }

  res.status(200).send('<Response/>');
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  DIALER WORKER MANAGEMENT
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const startDialerWorkerForCampaign = async (campaignId, tenantId) => {
  if (activeCampaignWorkers.has(campaignId)) {
    clearInterval(activeCampaignWorkers.get(campaignId));
    activeCampaignWorkers.delete(campaignId);
  }

  // Register tenantId so processCampaignCalls can retrieve it
  if (tenantId) campaignTenantMap.set(campaignId, tenantId);

  const resolvedTenantId = campaignTenantMap.get(campaignId);
  if (!resolvedTenantId) {
    return console.error(`[Worker] Cannot start worker for campaign ${campaignId} — no tenantId registered.`);
  }

  const tenantDb = getTenantDb(resolvedTenantId);
  const { Campaign } = getModels(tenantDb);

  const campaign = await Campaign.findById(campaignId);
  if (!campaign || campaign.status !== 'running') {
    return console.log(`[Worker] Campaign ${campaignId} is not running.`);
  }

  const intervalMs = Math.max(1000, 60000 / campaign.callsPerMinute);
  console.log(`[Worker] Starting campaign "${campaign.name}" at ${campaign.callsPerMinute} CPM`);

  const intervalId = setInterval(async () => {
    try {
      await processCampaignCalls(campaignId);
    } catch (error) {
      console.error(`[Worker] Error for campaign ${campaignId}:`, error.message);
    }
  }, intervalMs);

  activeCampaignWorkers.set(campaignId, intervalId);
};

const stopDialerWorkerForCampaign = (campaignId) => {
  if (activeCampaignWorkers.has(campaignId)) {
    clearInterval(activeCampaignWorkers.get(campaignId));
    activeCampaignWorkers.delete(campaignId);
    campaignTenantMap.delete(campaignId);
    console.log(`[Worker] Stopped campaign ${campaignId}`);
  }
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  CALL PROCESSING LOOP (runs on every worker tick)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const processCampaignCalls = async (campaignId) => {
  const tenantId = campaignTenantMap.get(campaignId);
  if (!tenantId) {
    return console.error(`[Worker] No tenantId for campaign ${campaignId} — stopping worker.`);
  }

  const tenantDb = getTenantDb(tenantId);
  const { Campaign, VoiceDialerLog, CallLog, ComplianceSettings } = getModels(tenantDb);

  const campaign = await Campaign.findById(campaignId)
    .select({ status: 1, name: 1, callsPerMinute: 1, assignedAgentId: 1, contactGroup: 1, voicemailUrl: 1, pressOneForwardTo: 1, pressTwoForwardTo: 1, pressOneLabel: 1, connectMode: 1, agentConnectMode: 1 })
    .lean();

  if (!campaign || campaign.status !== 'running') {
    stopDialerWorkerForCampaign(campaignId);
    return;
  }

  // ── Agent-connect backpressure: if all agents are busy, skip this tick ──────
  if (campaign.connectMode === 'agent' && campaign.agentConnectMode === 'any_available') {
    const { Agent } = getModels(tenantDb);
    const freeAgents = await Agent.countDocuments({ isOnCall: false });
    if (freeAgents === 0) {
      console.log(`[Worker] Campaign "${campaign.name}" — all agents busy, skipping tick.`);
      return;
    }
  }

  // Atomically claim the next queued contact so overlapping ticks never double-dial
  const queuedLogEntry = await VoiceDialerLog.findOneAndUpdate(
    { campaignId: campaign._id, status: 'queued' },
    { $set: { status: 'dialing', lastAttemptAt: new Date() }, $inc: { attemptCount: 1 } },
    { sort: { createdAt: 1 }, new: true }
  ).populate('contactId');

  if (!queuedLogEntry) {
    const activeDialing = await VoiceDialerLog.countDocuments({
      campaignId: campaign._id,
      status: { $in: ['dialing', 'in-progress'] },
    });
    if (activeDialing === 0) {
      await Campaign.findByIdAndUpdate(campaignId, { status: 'completed' });
      stopDialerWorkerForCampaign(campaignId);
      console.log(`[Worker] Campaign "${campaign.name}" completed.`);
    }
    return;
  }

  const contact = queuedLogEntry.contactId;
  if (!contact) {
    queuedLogEntry.status = 'failed';
    queuedLogEntry.twilioCallDetails = { error: 'Contact not found' };
    await queuedLogEntry.save();
    await Campaign.findByIdAndUpdate(campaignId, { $inc: { contactsCalled: 1, contactsCompleted: 1 } });
    return;
  }

  // ── Create initial CallLog ────────────────────────────────────────────────
  const callLog = new CallLog({
    campaignId: campaign._id,
    contactId: contact._id,
    phoneNumber: queuedLogEntry.phoneNumber,
    agentId: campaign.assignedAgentId || queuedLogEntry.agentId,
    status: 'initiated',
    to: queuedLogEntry.phoneNumber,
    from: queuedLogEntry.callerId,
    callType: 'outbound',
  });

  try {
    await callLog.save();
  } catch (saveError) {
    console.error('[Worker] Failed to save initial CallLog:', saveError.message);
    queuedLogEntry.status = 'failed';
    queuedLogEntry.twilioCallDetails = { error: saveError.message };
    await queuedLogEntry.save();
    await Campaign.findByIdAndUpdate(campaignId, { $inc: { contactsCalled: 1, contactsCompleted: 1 } });
    return;
  }

  // ── Compliance checks ─────────────────────────────────────────────────────
  const complianceSettings = await ComplianceSettings.getGlobalSettings();
  const complianceResult = await runAllComplianceChecks(
    contact, campaign, complianceSettings, queuedLogEntry.phoneNumber, tenantDb
  );

  if (!complianceResult.passed) {
    const blockedStatus = complianceResult.reason.includes('DNC') ? 'dnc-blocked' : 'compliance-blocked';
    const details = { reason: complianceResult.reason, complianceType: complianceResult.type };

    queuedLogEntry.status = blockedStatus;
    queuedLogEntry.twilioCallDetails = details;
    callLog.status = blockedStatus;
    callLog.twilioCallDetails = details;

    await Promise.all([queuedLogEntry.save(), callLog.save()]);
    await Campaign.findByIdAndUpdate(campaignId, { $inc: { contactsCalled: 1, contactsCompleted: 1 } });
    return;
  }

  // ── Place the call via the provider abstraction (Twilio, Telnyx, or Plivo) ─
  const { getProvider } = require('../utils/callProvider');
  const { BulkvsNumber, TwilioNumber, TelnyxNumber, PlivoNumber } = getModels(tenantDb);
  const callerIdNum = queuedLogEntry.callerId;
  let detectedProvider = null;

  try {
    const [plivoMatch, telnyxMatch] = await Promise.all([
      PlivoNumber.findOne({ phoneNumber: callerIdNum }).select('_id').lean(),
      TelnyxNumber.findOne({ phoneNumber: callerIdNum }).select('_id').lean(),
    ]);
    detectedProvider = plivoMatch ? 'plivo' : telnyxMatch ? 'telnyx' : await getProvider(tenantDb);
    console.log(`[Worker] Using provider: ${detectedProvider} for campaign ${campaignId}`);
  } catch (error) {
    console.error('[Worker] Provider init error:', error.message);
    queuedLogEntry.status = 'failed';
    queuedLogEntry.twilioCallDetails = { error: error.message };
    callLog.status = 'failed';
    await Promise.all([queuedLogEntry.save(), callLog.save()]);
    await Campaign.findByIdAndUpdate(campaignId, { $inc: { contactsCalled: 1, contactsCompleted: 1 } });
    return;
  }

  try {
    const baseUrl = getWebhookBaseUrl();
    const ivrUrl = `${baseUrl}/api/dialer/outbound-ivr` +
      `?customerPhoneNumber=${encodeURIComponent(queuedLogEntry.phoneNumber)}` +
      `&twilioCallerId=${encodeURIComponent(queuedLogEntry.callerId)}` +
      `&campaignId=${encodeURIComponent(campaignId)}` +
      `&contactId=${encodeURIComponent(contact._id)}` +
      `&tenantId=${encodeURIComponent(tenantId)}` +
      (detectedProvider === 'plivo' ? '&provider=plivo' : '');

    const statusCallbackUrl = `${baseUrl}/api/dialer/twilio-status-callback?tenantId=${encodeURIComponent(tenantId)}`;
    const amdCallbackUrl = `${baseUrl}/api/dialer/amd-callback?tenantId=${encodeURIComponent(tenantId)}${detectedProvider === 'plivo' ? '&provider=plivo' : ''}`;
    const recCallbackUrl = `${baseUrl}/api/dialer/recording-status-callback?tenantId=${encodeURIComponent(tenantId)}`;

    // ── Provider-agnostic call creation ─────────────────────────────────
    const call = await makeCall(tenantDb, {
      provider: detectedProvider,
      to: queuedLogEntry.phoneNumber,
      from: queuedLogEntry.callerId,
      url: ivrUrl,
      statusCallback: statusCallbackUrl,
      recordingStatusCallback: recCallbackUrl,
      record: true,
      machineDetection: 'DetectMessageEnd',
      asyncAmdStatusCallback: amdCallbackUrl,
    });

    queuedLogEntry.callSid = call.sid;
    queuedLogEntry.lastDialedAt = new Date();
    queuedLogEntry.dialCount = (queuedLogEntry.dialCount || 0) + 1;
    callLog.callSid = call.sid;
    callLog.status = 'dialing';

    await Promise.all([
      queuedLogEntry.save(),
      callLog.save(),
      BulkvsNumber.updateOne({ phoneNumber: callerIdNum }, { $inc: { dialCount: 1 }, $set: { lastDialedAt: new Date() } }),
      TwilioNumber.updateOne({ phoneNumber: callerIdNum }, { $inc: { dialCount: 1 }, $set: { lastDialedAt: new Date() } }),
      TelnyxNumber.updateOne({ phoneNumber: callerIdNum }, { $inc: { dialCount: 1 }, $set: { lastDialedAt: new Date() } }),
      PlivoNumber.updateOne({ phoneNumber: callerIdNum }, { $inc: { dialCount: 1 }, $set: { lastDialedAt: new Date() } }),
    ]);

    await Campaign.findByIdAndUpdate(campaignId, { $inc: { contactsCalled: 1 } });

  } catch (error) {
    console.error(`[Worker] Call failed to ${queuedLogEntry.phoneNumber}:`, error.message);
    queuedLogEntry.status = 'failed';
    queuedLogEntry.twilioCallDetails = { error: error.message };
    callLog.status = 'failed';
    await Promise.all([queuedLogEntry.save(), callLog.save()]);
    await Campaign.findByIdAndUpdate(campaignId, { $inc: { contactsCalled: 1, contactsCompleted: 1 } });
  }
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  SERVER BOOT — restart workers for running campaigns
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * On server boot, scans all known tenant databases for campaigns with status
 * 'running' and restarts their workers.
 *
 * tenantIds come from connectionManager's _knownTenants set (already populated
 * if tenants connected before the last restart) or from a future TenantRegistry
 * collection. For now, we use getConnectionHealth().tenantDbs.
 */
exports.startActiveCampaignWorkersOnBoot = async () => {
  try {
    const { tenantDbs } = getConnectionHealth();
    console.log(`[Boot] Checking ${tenantDbs.length} tenant databases for running campaigns...`);

    for (const dbName of tenantDbs) {
      // dbName format: "tenant_<adminId>"
      const tenantId = dbName.replace(/^tenant_/, '');
      try {
        const tenantDb = getTenantDb(tenantId);
        const { Campaign } = getModels(tenantDb);
        const runningCampaigns = await Campaign.find({ status: 'running' }).lean();

        for (const campaign of runningCampaigns) {
          const campaignIdStr = campaign._id.toString();
          campaignTenantMap.set(campaignIdStr, tenantId);
          await startDialerWorkerForCampaign(campaignIdStr, tenantId);
        }

        if (runningCampaigns.length > 0) {
          console.log(`[Boot] Tenant "${tenantId}": Restarted ${runningCampaigns.length} campaign worker(s).`);
        }
      } catch (err) {
        console.error(`[Boot] Failed to check tenant "${tenantId}":`, err.message);
      }
    }
  } catch (error) {
    console.error('[Boot] Error starting campaign workers on boot:', error);
  }
};

/**
 * Reconcile any active calls stuck in 'dialing' or 'in-progress' beyond 4 minutes
 * (protects reports if a webhook was dropped or misconfigured).
 */
exports.reconcileStuckCampaignCalls = async () => {
  const { tenantDbs } = getConnectionHealth();
  const staleCutoff = new Date(Date.now() - 4 * 60 * 1000);
  const hardTimeoutCutoff = new Date(Date.now() - 30 * 60 * 1000);

  for (const dbName of tenantDbs) {
    const tenantId = dbName.replace(/^tenant_/, '');
    try {
      const tenantDb = getTenantDb(tenantId);
      const { VoiceDialerLog, CallLog, Campaign } = getModels(tenantDb);
      const stuckLogs = await VoiceDialerLog.find({
        status: { $in: ['dialing', 'in-progress'] },
        updatedAt: { $lte: staleCutoff },
      }).limit(50);

      for (const log of stuckLogs) {
        let finalStatus = null;
        let finalDuration = log.callDuration || 0;
        let note = '';

        if (log.callSid) {
          const details = await fetchCallDetails(tenantDb, log.callSid);
          if (details?.status && !['queued', 'ringing', 'in-progress'].includes(details.status)) {
            finalDuration = details.duration ?? finalDuration;
            finalStatus = details.status === 'completed'
              ? (finalDuration > 0 || log.status === 'answered' || log.status === 'in-progress' ? 'completed' : 'no-answer')
              : details.status;
          }
        }

        if (!finalStatus && log.updatedAt <= hardTimeoutCutoff) {
          finalStatus = log.callSid ? 'no-answer' : 'failed';
          note = 'Auto-finalized after webhook timeout';
        }

        if (finalStatus) {
          const prevStatus = log.status;
          log.status = finalStatus;
          log.callDuration = finalDuration;
          if (note) log.twilioCallDetails = { ...(log.twilioCallDetails || {}), error: note };
          await log.save().catch(() => {});

          if (log.callSid) {
            await CallLog.findOneAndUpdate(
              { callSid: log.callSid },
              {
                status: finalStatus,
                callDuration: finalDuration,
                ...(note ? { 'twilioCallDetails.error': note } : {}),
              }
            ).catch(() => {});
          }

          if (!['completed', 'failed', 'no-answer', 'busy', 'canceled'].includes(prevStatus)) {
            await Campaign.findByIdAndUpdate(log.campaignId, { $inc: { contactsCompleted: 1 } }).catch(() => {});
          }

          const remaining = await VoiceDialerLog.countDocuments({
            campaignId: log.campaignId,
            status: { $in: ['queued', 'dialing', 'in-progress'] },
          });
          if (remaining === 0) {
            await Campaign.findOneAndUpdate({ _id: log.campaignId, status: 'running' }, { $set: { status: 'completed' } });
            stopDialerWorkerForCampaign(log.campaignId.toString());
          }
        }
      }
    } catch (err) {
      console.error(`[Watchdog] Tenant "${tenantId}" error:`, err.message);
    }
  }
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  CONTACT NUMBER USAGE ANALYTICS (per-tenant)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * GET /api/dialer/number-usage
 * Returns per-phone-number dial statistics for this tenant.
 * Query params:
 *   ?phoneNumber  — filter to a specific number
 *   ?days=180     — return numbers dialed within last N days (default: all)
 *   ?sort=count|recent  — sort by dialCount desc or lastDialedAt desc (default: recent)
 *   ?page, ?limit — pagination (default limit 50)
 */
exports.getNumberUsage = async (req, res) => {
  try {
    const { VoiceDialerLog, Campaign } = getModels(req.tenantDb);

    const page = Math.max(1, parseInt(req.query.page || '1', 10));
    const limit = Math.min(200, parseInt(req.query.limit || '50', 10));
    const skip = (page - 1) * limit;
    const sortField = req.query.sort === 'count' ? 'dialCount' : 'lastDialedAt';
    const days = req.query.days ? parseInt(req.query.days, 10) : null;
    const phoneFilter = req.query.phoneNumber || null;

    // Build match
    const match = {};
    if (phoneFilter) match.phoneNumber = phoneFilter;
    if (days) {
      const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      match.lastDialedAt = { $gte: cutoff };
    }

    // Aggregate: group by phoneNumber, sum dialCount, get last campaign info
    const [results, total] = await Promise.all([
      VoiceDialerLog.aggregate([
        { $match: match },
        {
          $group: {
            _id: '$phoneNumber',
            dialCount: { $sum: '$dialCount' },
            lastDialedAt: { $max: '$lastDialedAt' },
            campaigns: { $addToSet: '$campaignId' },
            statuses: { $addToSet: '$status' },
          }
        },
        { $sort: { [sortField === 'dialCount' ? 'dialCount' : 'lastDialedAt']: -1 } },
        { $skip: skip },
        { $limit: limit },
        {
          $project: {
            phoneNumber: '$_id',
            dialCount: 1,
            lastDialedAt: 1,
            campaigns: 1,
            statuses: 1,
            _id: 0,
          }
        },
      ]),
      VoiceDialerLog.countDocuments(match),
    ]);

    res.status(200).json({
      message: 'Number usage data retrieved.',
      total,
      page,
      totalPages: Math.ceil(total / limit),
      data: results,
    });
  } catch (error) {
    console.error('[Dialer] getNumberUsage error:', error.message);
    res.status(500).json({ message: 'Server error fetching number usage.', error: error.message });
  }
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  AMD CALLBACK  — Async Answering Machine Detection
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//
//  Twilio fires this AFTER DetectMessageEnd when it knows if it's a machine.
//  AnsweredBy values: human | machine_start | machine_end_beep |
//                    machine_end_silence | fax | unknown
//
//  Strategy:
//  - machine_end_beep / machine_end_silence → voicemail detected after beep.
//    Redirect the live call to play the voicemail MP3 then hang up.
//  - human / unknown → IVR gather already running, do nothing.
//
// @route   POST /api/dialer/amd-callback
// @access  Public (Twilio webhook)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
exports.amdCallback = async (req, res) => {
  const CallSid = req.body.CallSid || req.body.CallUUID;
  const AnsweredBy = req.body.AnsweredBy || (String(req.body.Machine || '').toLowerCase() === 'true' ? 'machine_end_beep' : 'human');
  const isPlivoAmd = Boolean(req.body.CallUUID || req.query.provider === 'plivo');
  const tenantId = req.query.tenantId;

  console.log(`[AMD] CallSid=${CallSid}, AnsweredBy=${AnsweredBy}, Provider=${isPlivoAmd ? 'plivo' : 'twilio'}, Tenant=${tenantId}`);

  const isMachineAfterBeep = ['machine_end_beep', 'machine_end_silence'].includes(AnsweredBy);

  if (!isMachineAfterBeep || !tenantId || !CallSid) {
    return res.status(204).send();
  }

  try {
    const tenantDb = getTenantDb(tenantId);
    const { VoiceDialerLog, CallLog } = getModels(tenantDb);

    const logEntry = await VoiceDialerLog.findOne({ callSid: CallSid })
      .populate({ path: 'campaignId', select: 'voicemailUrl' })
      .lean();

    const voicemailUrl = logEntry?.campaignId?.voicemailUrl;
    const baseUrl = getWebhookBaseUrl();

    if (!voicemailUrl) {
      console.log(`[AMD] No voicemail URL for campaign of call ${CallSid}. Hanging up.`);

      await updateCall(
        tenantDb,
        CallSid,
        isPlivoAmd ? `${baseUrl}/api/dialer/plivo-voicemail-xml` : '<Response><Hangup/></Response>'
      );

      await Promise.all([
        VoiceDialerLog.findOneAndUpdate({ callSid: CallSid }, { status: 'voicemail-no-msg' }),
        CallLog.findOneAndUpdate({ callSid: CallSid }, { status: 'voicemail-no-msg' }),
      ]).catch(() => { });

      return res.status(204).send();
    }

    const filename = voicemailUrl.startsWith('http')
      ? (() => { try { return new URL(voicemailUrl).pathname; } catch { return voicemailUrl; } })()
      : voicemailUrl;
    const filenameOnly = filename.split('/').pop();
    const mp3Url = `${baseUrl}/api/upload/play/${filenameOnly}`;

    await updateCall(
      tenantDb,
      CallSid,
      isPlivoAmd
        ? `${baseUrl}/api/dialer/plivo-voicemail-xml?url=${encodeURIComponent(mp3Url)}`
        : `<Response><Play>${mp3Url}</Play><Hangup/></Response>`
    );

    console.log(`[AMD] Voicemail dropped for ${CallSid}: ${mp3Url}`);

    // Update both logs to reflect voicemail was left
    await Promise.all([
      VoiceDialerLog.findOneAndUpdate({ callSid: CallSid }, { status: 'voicemail-left' }),
      CallLog.findOneAndUpdate({ callSid: CallSid }, { status: 'voicemail-left' }),
    ]).catch((err) => console.error('[AMD] Log update failed:', err.message));

  } catch (err) {
    console.error(`[AMD] Error handling AMD callback for ${CallSid}:`, err.message);
  }

  res.status(204).send();
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  MANUAL DIALER  (Direct Browser WebRTC Audio + My Phone Click-to-Call Bridge)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// [Hydrogen 4] Shared helpers for manual WebRTC & Phone Bridge signing/validation
const getManualBaseUrl = getWebhookBaseUrl;

const signBridgePayload = ({ tenantId, to, callerId, callLogId }) => {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET missing for bridge signature.');
  const payload = `${tenantId}|${to}|${callerId}|${callLogId}`;
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
};

const verifyBridgeSignature = ({ tenantId, to, callerId, callLogId, sig }) => {
  if (!sig || !process.env.JWT_SECRET) return false;
  const expected = signBridgePayload({ tenantId, to, callerId, callLogId });
  const a = Buffer.from(String(sig), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const verifyTwilioWebhook = (req, authToken) => {
  if (!authToken) return false;
  const sig = req.headers['x-twilio-signature'];
  if (!sig) return false;
  const baseUrl = getManualBaseUrl();
  const cand1 = `${baseUrl}${req.originalUrl}`;
  const cand2 = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
  return (
    Twilio.validateRequest(authToken, sig, cand1, req.body || {}) ||
    Twilio.validateRequest(authToken, sig, cand2, req.body || {})
  );
};

/**
 * [Hydrogen 4] GET /api/dialer/voice-token
 * Auto-provisions a per-tenant Twilio TwiML App + API Key (encrypted in DB) and
 * returns a short-lived WebRTC AccessToken so the user can talk directly from browser mic.
 */
exports.getManualVoiceToken = async (req, res) => {
  const tenantId = req.tenantId;
  const tenantDb = req.tenantDb;

  try {
    const { Setting } = getModels(tenantDb);
    const settings = await Setting.findOne({});
    const provider = (settings?.provider || 'twilio').toLowerCase();

    if (provider === 'telnyx' || provider === 'plivo') {
      return res.status(200).json({
        supported: false,
        provider,
        reason: `Browser Mic mode requires Twilio. Switch to "My Phone Bridge" for ${provider === 'plivo' ? 'Plivo' : 'Telnyx'} caller IDs.`,
      });
    }

    const { accountSID, authToken } = await getTwilioSettings(tenantDb);
    if (!accountSID || !authToken || accountSID.startsWith('placeholder')) {
      return res.status(200).json({
        supported: false,
        provider: 'twilio',
        reason: 'Twilio Account SID & Auth Token are not configured in Settings.',
      });
    }

    const baseUrl = getManualBaseUrl();
    const desiredVoiceUrl = `${baseUrl}/api/dialer/manual-browser-twiml?tenantId=${encodeURIComponent(tenantId)}`;
    const client = Twilio(accountSID, authToken);

    let needsSave = false;
    let twimlAppSid = settings?.twilioTwimlAppSid || null;
    let apiKeySid = settings?.twilioApiKeySid || null;
    let apiKeySecret = settings?.twilioApiKeySecret || null;

    if (!twimlAppSid) {
      const existingApps = await client.applications.list({ friendlyName: 'NovaDial Browser Softphone', limit: 1 });
      if (existingApps.length > 0) {
        twimlAppSid = existingApps[0].sid;
        if (existingApps[0].voiceUrl !== desiredVoiceUrl || existingApps[0].voiceMethod !== 'POST') {
          await client.applications(twimlAppSid).update({ voiceUrl: desiredVoiceUrl, voiceMethod: 'POST' });
        }
      } else {
        const createdApp = await client.applications.create({
          friendlyName: 'NovaDial Browser Softphone',
          voiceUrl: desiredVoiceUrl,
          voiceMethod: 'POST',
        });
        twimlAppSid = createdApp.sid;
      }
      needsSave = true;
    } else if (req.query.refresh === '1') {
      await client.applications(twimlAppSid).update({ voiceUrl: desiredVoiceUrl, voiceMethod: 'POST' }).catch(() => { });
    }

    if (!apiKeySid || !apiKeySecret) {
      const newKey = await client.newKeys.create({ friendlyName: 'NovaDial Browser Voice Key' });
      apiKeySid = newKey.sid;
      apiKeySecret = newKey.secret;
      needsSave = true;
    }

    if (needsSave && settings) {
      settings.twilioTwimlAppSid = twimlAppSid;
      settings.twilioApiKeySid = apiKeySid;
      settings.twilioApiKeySecret = apiKeySecret;
      await settings.save();
    }

    const { AccessToken } = Twilio.jwt;
    const { VoiceGrant } = AccessToken;
    const identity = `agent_${String(req.user?._id || req.user?.id || 'admin').replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const accessToken = new AccessToken(accountSID, apiKeySid, apiKeySecret, { identity, ttl: 3600 });
    accessToken.addGrant(new VoiceGrant({ outgoingApplicationSid: twimlAppSid, incomingAllow: false }));

    return res.status(200).json({
      supported: true,
      provider: 'twilio',
      token: accessToken.toJwt(),
      identity,
    });
  } catch (err) {
    console.error('[ManualVoiceToken][Hydrogen 4] Error:', err.message);
    return res.status(200).json({
      supported: false,
      provider: 'twilio',
      reason: `Browser WebRTC setup failed (${err.message}). You can still use "My Phone Bridge" mode to talk directly.`,
    });
  }
};

/**
 * [Hydrogen 4] POST /api/dialer/manual-browser-twiml
 * Twilio TwiML App webhook called when user initiates an outbound browser WebRTC call.
 * Validates X-Twilio-Signature to prevent toll fraud, enforces DNC, logs CallLog, and <Dial>s destination.
 */
exports.manualBrowserTwiml = async (req, res) => {
  const voiceResponse = new Twilio.twiml.VoiceResponse();
  const tenantId = req.query.tenantId;
  const rawTo = req.body.To || req.query.To;
  const rawCallerId = req.body.CallerId || req.body.callerId || '';
  const parentCallSid = req.body.CallSid;

  if (!tenantId || !rawTo) {
    voiceResponse.say({ voice: 'Polly.Amy' }, 'Missing call parameters. Goodbye.');
    voiceResponse.hangup();
    res.type('text/xml');
    return res.status(400).send(voiceResponse.toString());
  }

  try {
    const tenantDb = getTenantDb(tenantId);
    const { authToken, byocTrunkSid } = await getTwilioSettings(tenantDb);
    const reqProvider = (req.body.Provider || '').toLowerCase();

    if (!verifyTwilioWebhook(req, authToken)) {
      console.warn(`[ManualBrowserTwiML][Hydrogen 4] Rejected invalid Twilio signature for tenant=${tenantId}`);
      return res.status(403).send('<Response><Say>Unauthorized request.</Say><Hangup/></Response>');
    }

    const reqPrefix = sanitizeCountryPrefix(req.body.countryCode || req.query.countryCode, '+1', false);
    const normalizedTo = normalizePhoneNumber(rawTo, reqPrefix);
    const callerId = normalizePhoneNumber(rawCallerId, '+1') || rawCallerId;
    if (!normalizedTo) {
      voiceResponse.say({ voice: 'Polly.Amy' }, 'Invalid destination phone number. Goodbye.');
      voiceResponse.hangup();
      res.type('text/xml');
      return res.send(voiceResponse.toString());
    }

    const { CallLog, DNCContact } = getModels(tenantDb);
    // [Hydrogen 4] Original used normalizedTo.slice(2): const dncEntry = await DNCContact.findOne({ phone: { $in: [normalizedTo, normalizedTo.slice(2)] } }).lean();
    const dncEntry = await DNCContact.findOne({ phone: { $in: extractLookupVariants(normalizedTo) } }).lean();
    if (dncEntry) {
      voiceResponse.say({ voice: 'Polly.Amy' }, 'This number is on the Do Not Call list. Goodbye.');
      voiceResponse.hangup();
      res.type('text/xml');
      return res.send(voiceResponse.toString());
    }

    const callLog = await CallLog.create({
      campaignId: null,
      contactId: null,
      phoneNumber: normalizedTo,
      callSid: parentCallSid || `browser_${Date.now()}`,
      status: 'dialing',
      to: normalizedTo,
      from: callerId || normalizedTo,
      callType: 'manual',
    });

    const baseUrl = getManualBaseUrl();
    const recCallbackUrl = `${baseUrl}/api/dialer/recording-status-callback?tenantId=${encodeURIComponent(tenantId)}&callLogId=${encodeURIComponent(callLog._id.toString())}`;
    const actionUrl = `${baseUrl}/api/dialer/manual-dial-complete?tenantId=${encodeURIComponent(tenantId)}&callLogId=${encodeURIComponent(callLog._id.toString())}`;
    const legStatusUrl = `${baseUrl}/api/dialer/twilio-status-callback?tenantId=${encodeURIComponent(tenantId)}&callLogId=${encodeURIComponent(callLog._id.toString())}&parentCallSid=${encodeURIComponent(parentCallSid || '')}`;

    const dial = voiceResponse.dial({
      callerId: callerId || normalizedTo,
      record: 'record-from-answer',
      recordingStatusCallback: recCallbackUrl,
      recordingStatusCallbackMethod: 'POST',
      action: actionUrl,
      method: 'POST',
      timeout: 35,
    });
    const numberOpts = {
      statusCallbackEvent: 'initiated ringing answered completed',
      statusCallback: legStatusUrl,
      statusCallbackMethod: 'POST',
      ...(reqProvider === 'bulkvs' && byocTrunkSid && /^BY[0-9a-fA-F]{32}$/.test(byocTrunkSid)
        ? { byoc: byocTrunkSid }
        : {}),
    };
    dial.number(numberOpts, normalizedTo);

    res.type('text/xml');
    return res.send(voiceResponse.toString());
  } catch (err) {
    console.error('[ManualBrowserTwiML][Hydrogen 4] Error:', err.message);
    voiceResponse.say({ voice: 'Polly.Amy' }, 'An error occurred connecting your call. Goodbye.');
    voiceResponse.hangup();
    res.type('text/xml');
    return res.status(500).send(voiceResponse.toString());
  }
};

/**
 * [Hydrogen 4] GET/POST /api/dialer/manual-bridge-twiml
 * Called by Twilio/Telnyx when the user answers their own phone in "My Phone Bridge" mode.
 * Verifies HMAC signature before bridging audio directly to the friend/customer number.
 */
exports.manualBridgeTwiml = async (req, res) => {
  const voiceResponse = new Twilio.twiml.VoiceResponse();
  const isPlivoBridge = Boolean(req.body?.CallUUID || req.query?.provider === 'plivo');
  const { tenantId, to, callerId, callLogId, sig } = req.query;

  if (!tenantId || !to || !callerId || !callLogId || !verifyBridgeSignature({ tenantId, to, callerId, callLogId, sig })) {
    console.warn(`[ManualBridgeTwiML][Hydrogen 4] Rejected invalid HMAC signature for tenant=${tenantId}`);
    res.type('text/xml');
    if (isPlivoBridge) return res.status(403).send(buildPlivoSpeakHangupXml('Unauthorized bridge request. Goodbye.'));
    voiceResponse.say({ voice: 'Polly.Amy' }, 'Unauthorized bridge request. Goodbye.');
    voiceResponse.hangup();
    return res.status(403).send(voiceResponse.toString());
  }

  try {
    const baseUrl = getManualBaseUrl();
    const recCallbackUrl = `${baseUrl}/api/dialer/recording-status-callback?tenantId=${encodeURIComponent(tenantId)}&callLogId=${encodeURIComponent(callLogId)}`;
    const actionUrl = `${baseUrl}/api/dialer/manual-dial-complete?tenantId=${encodeURIComponent(tenantId)}&callLogId=${encodeURIComponent(callLogId)}`;

    res.type('text/xml');
    if (isPlivoBridge) {
      return res.send(buildPlivoDialXml({
        callerId,
        number: to,
        actionUrl,
        recordingCallbackUrl: recCallbackUrl,
        timeout: 35,
        introText: 'Connecting your call now.',
      }));
    }

    voiceResponse.say({ voice: 'Polly.Amy' }, 'Connecting your call now.');
    const dial = voiceResponse.dial({
      callerId,
      record: 'record-from-answer',
      recordingStatusCallback: recCallbackUrl,
      recordingStatusCallbackMethod: 'POST',
      action: actionUrl,
      method: 'POST',
      timeout: 35,
    });
    dial.number(to);

    return res.send(voiceResponse.toString());
  } catch (err) {
    console.error('[ManualBridgeTwiML][Hydrogen 4] Error:', err.message);
    res.type('text/xml');
    if (isPlivoBridge) return res.status(500).send(buildPlivoSpeakHangupXml('Unable to connect your call. Goodbye.'));
    voiceResponse.say({ voice: 'Polly.Amy' }, 'Unable to connect your call. Goodbye.');
    voiceResponse.hangup();
    return res.status(500).send(voiceResponse.toString());
  }
};

/**
 * [Hydrogen 4] POST /api/dialer/manual-dial-complete
 * <Dial action="..."> callback that finalizes manual CallLog status & duration cleanly.
 */
exports.manualDialComplete = async (req, res) => {
  const { tenantId, callLogId, parentCallSid } = req.query;
  const CallSid = req.body?.CallSid || req.body?.CallUUID;
  const rawDialStatus = String(req.body?.DialCallStatus || req.body?.DialBLegStatus || req.body?.CallStatus || '').toLowerCase();
  const DialCallStatus = rawDialStatus === 'cancel' ? 'canceled' : rawDialStatus;
  const DialCallDuration = req.body?.DialCallDuration ?? req.body?.DialBLegDuration ?? req.body?.Duration ?? req.body?.BillDuration;
  const RecordingUrl = req.body?.RecordingUrl || req.body?.RecordUrl;

  try {
    if (tenantId) {
      const tenantDb = getTenantDb(tenantId);
      const { CallLog } = getModels(tenantDb);
      const statusMap = {
        completed: 'completed',
        answered: 'completed',
        'no-answer': 'no-answer',
        busy: 'busy',
        failed: 'failed',
        canceled: 'completed',
      };
      const finalStatus = statusMap[DialCallStatus] || 'completed';
      const normalizedRec = RecordingUrl
        ? (/\.mp3(\?|$)/i.test(String(RecordingUrl)) ? String(RecordingUrl) : `${RecordingUrl}.mp3`)
        : null;
      const filter = callLogId ? { _id: callLogId } : { callSid: parentCallSid || CallSid };
      await CallLog.findOneAndUpdate(filter, {
        status: finalStatus,
        callType: 'manual',
        ...(DialCallDuration && { callDuration: parseInt(DialCallDuration, 10) }),
        ...(normalizedRec && { callRecordingUrl: normalizedRec }),
      });
    }
  } catch (err) {
    console.warn('[ManualDialComplete][Hydrogen 4] Log update warning:', err.message);
  }

  res.type('text/xml');
  return res.status(200).send('<Response><Hangup/></Response>');
};

/**
 * POST /api/dialer/manual-call
 * Place a single ad-hoc manual call bridged to the agent/user's own phone (`bridgeNumber`).
 * Body: { toNumber, callerId, bridgeNumber, contactId?, provider? }
 * Saves a CallLog with callType:'manual' — visible in Call Logs with tag.
 */
exports.manualCall = async (req, res) => {
  // [Hydrogen 4] Added bridgeNumber & countryCode so manual calls support +1, +91, and international prefixes
  const { toNumber, callerId, bridgeNumber, contactId, provider, countryCode } = req.body;

  if (!toNumber || !callerId) {
    return res.status(400).json({ message: 'toNumber and callerId are required.' });
  }

  const reqPrefix = sanitizeCountryPrefix(countryCode, '+1', false);
  const normalizedTo = normalizePhoneNumber(toNumber, reqPrefix);
  if (!normalizedTo) {
    return res.status(400).json({ message: 'Invalid destination number format. Use E.164 (e.g. +91...) or 10-digit format with a country prefix.' });
  }

  const normalizedBridge = bridgeNumber ? normalizePhoneNumber(bridgeNumber, reqPrefix) : null;
  if (!normalizedBridge) {
    return res.status(400).json({
      message: 'Please enter Your Phone Number to bridge the call, or switch to Browser Mic mode to talk directly from your browser.',
    });
  }

  const tenantId = req.tenantId;
  const tenantDb = req.tenantDb;

  try {
    const { CallLog, DNCContact, PlivoNumber, TelnyxNumber } = getModels(tenantDb);
    let resolvedProvider = provider;
    if (!resolvedProvider || !['twilio', 'telnyx', 'plivo'].includes(String(resolvedProvider).toLowerCase())) {
      const [plivoOwn, telnyxOwn] = await Promise.all([
        PlivoNumber.findOne({ phoneNumber: callerId }).select('_id').lean(),
        TelnyxNumber.findOne({ phoneNumber: callerId }).select('_id').lean(),
      ]);
      if (plivoOwn) resolvedProvider = 'plivo';
      else if (telnyxOwn) resolvedProvider = 'telnyx';
    }

    // DNC check (multi-country safe)
    // [Hydrogen 4] Original: const dncEntry = await DNCContact.findOne({ phone: { $in: [normalizedTo, normalizedTo.slice(2)] } }).lean();
    const dncEntry = await DNCContact.findOne({ phone: { $in: extractLookupVariants(normalizedTo) } }).lean();
    if (dncEntry) {
      return res.status(403).json({ message: 'This number is on the DNC list and cannot be called.' });
    }

    // [Hydrogen 4] Create manual CallLog entry first so HMAC bridge URL includes callLogId
    const callLog = await CallLog.create({
      campaignId: null,
      contactId: contactId || null,
      phoneNumber: normalizedTo,
      status: 'dialing',
      to: normalizedTo,
      from: callerId,
      callType: 'manual',
      agentId: req.user?._id || null,
    });

    const baseUrl = getManualBaseUrl();
    const callLogId = callLog._id.toString();
    const sig = signBridgePayload({ tenantId, to: normalizedTo, callerId, callLogId });
    const bridgeTwimlUrl =
      `${baseUrl}/api/dialer/manual-bridge-twiml` +
      `?tenantId=${encodeURIComponent(tenantId)}` +
      `&to=${encodeURIComponent(normalizedTo)}` +
      `&callerId=${encodeURIComponent(callerId)}` +
      `&callLogId=${encodeURIComponent(callLogId)}` +
      `&sig=${encodeURIComponent(sig)}` +
      (resolvedProvider === 'plivo' ? '&provider=plivo' : '');

    const statusCallbackUrl = `${baseUrl}/api/dialer/twilio-status-callback?tenantId=${encodeURIComponent(tenantId)}&callLogId=${encodeURIComponent(callLogId)}`;
    const recCallbackUrl = `${baseUrl}/api/dialer/recording-status-callback?tenantId=${encodeURIComponent(tenantId)}&callLogId=${encodeURIComponent(callLogId)}`;

    let call;
    try {
      call = await makeCall(tenantDb, {
        to: normalizedBridge,
        from: callerId,
        provider: resolvedProvider,
        url: bridgeTwimlUrl,
        statusCallback: statusCallbackUrl,
        recordingStatusCallback: recCallbackUrl,
        record: true,
      });
    } catch (providerErr) {
      await CallLog.findByIdAndUpdate(callLog._id, { status: 'failed' }).catch(() => { });
      throw providerErr;
    }

    callLog.callSid = call.sid;
    await callLog.save();

    res.status(201).json({
      message: 'Calling your phone now — answer to connect directly with ' + normalizedTo + '.',
      callSid: call.sid,
      status: call.status,
      callLogId: callLog._id,
    });

  } catch (err) {
    console.error('[ManualCall] Error:', err.message);
    res.status(500).json({ message: 'Failed to place manual call.', error: err.message });
  }
};
