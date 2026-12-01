'use strict';
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  BULKVS CALLER ID CONTROLLER  (Per-Tenant)
//  BulkVS numbers connect to Twilio via BYOC trunk — all API calls go through
//  Twilio, not directly to BulkVS. This controller manages:
//    · Import / CRUD for BulkVS numbers
//    · Inbound call TwiML webhook (Twilio calls this via BYOC trunk)
//    · Global + per-number call forwarding configuration
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const { getTenantDb } = require('../db/connectionManager');
const { getModels } = require('../models/tenantModels');

// ─── Helpers ──────────────────────────────────────────────────────────────────
const toE164 = (raw) => {
  if (!raw || typeof raw !== 'string') return null;
  const digits = raw.replace(/[^\d+]/g, '');
  if (/^\+1\d{10}$/.test(digits)) return digits;
  if (/^\+\d{8,15}$/.test(digits)) return digits;
  if (/^\d{10}$/.test(digits)) return `+1${digits}`;
  if (/^1\d{10}$/.test(digits)) return `+${digits}`;
  return null;
};

const parseNumbersFromText = (text) => {
  if (!text) return [];
  const phoneRegex = /(?:\+1\s?)?(?:\(\d{3}\)|\d{3})[\s.\-]?\d{3}[\s.\-]?\d{4}/g;
  const raw = text.match(phoneRegex) || [];
  const seen = new Set(); const results = [];
  for (const r of raw) {
    const e164 = toE164(r);
    if (e164 && !seen.has(e164)) { seen.add(e164); results.push(e164); }
  }
  return results;
};

// ─── getNumbers ───────────────────────────────────────────────────────────────
// GET /api/bulkvs-numbers?page=1&limit=50&status=active&search=
exports.getNumbers = async (req, res) => {
  try {
    const { BulkvsNumber } = getModels(req.tenantDb);
    const page = Math.max(1, parseInt(req.query.page || '1', 10));
    const requestedLimit = req.query.limit === 'all' ? 10000 : parseInt(req.query.limit || '50', 10);
    const limit = Math.min(10000, Math.max(1, requestedLimit));
    const skip = (page - 1) * limit;
    const status = req.query.status || null;
    const search = req.query.search || null;

    const filter = {};
    if (status && status !== 'all') filter.status = status;
    if (search) filter.phoneNumber = { $regex: search.replace(/\D/g, ''), $options: 'i' };

    const [numbers, total] = await Promise.all([
      BulkvsNumber.find(filter).sort({ importedAt: -1 }).skip(skip).limit(limit).lean(),
      BulkvsNumber.countDocuments(filter),
    ]);
    const [totalCount, activeCount] = await Promise.all([
      BulkvsNumber.countDocuments({}),
      BulkvsNumber.countDocuments({ status: 'active' }),
    ]);

    res.status(200).json({
      numbers, total, page,
      totalPages: Math.ceil(total / limit),
      stats: { total: totalCount, active: activeCount, inactive: totalCount - activeCount },
    });
  } catch (error) {
    console.error('[BulkVS] getNumbers error:', error.message);
    res.status(500).json({ message: 'Server error.', error: error.message });
  }
};

// ─── importNumbers ────────────────────────────────────────────────────────────
// POST /api/bulkvs-numbers/import
// Body: { text: "...pasted from PDF...", label: "Batch 1" }
exports.importNumbers = async (req, res) => {
  const { text, numbers: rawList, label } = req.body;
  let parsed = [];
  if (rawList && Array.isArray(rawList)) {
    rawList.forEach(r => { const e = toE164(r); if (e) parsed.push(e); });
  } else if (text) {
    parsed = parseNumbersFromText(text);
  }
  if (parsed.length === 0) {
    return res.status(400).json({ message: 'No valid phone numbers found. Make sure they are in US format e.g. (202) 217-0022' });
  }
  try {
    const { BulkvsNumber } = getModels(req.tenantDb);
    const ops = parsed.map(phoneNumber => ({
      updateOne: {
        filter: { phoneNumber },
        update: { $setOnInsert: { phoneNumber, label: label || '', status: 'active', importedAt: new Date() } },
        upsert: true,
      },
    }));
    const result = await BulkvsNumber.bulkWrite(ops, { ordered: false });
    const inserted = result.upsertedCount || 0;
    const existing = parsed.length - inserted;
    res.status(200).json({
      message: `Imported ${inserted} new number(s). ${existing} already existed (skipped).`,
      parsed: parsed.length, inserted, skipped: existing, sample: parsed.slice(0, 5),
    });
  } catch (error) {
    console.error('[BulkVS] importNumbers error:', error.message);
    res.status(500).json({ message: 'Failed to import numbers.', error: error.message });
  }
};

// ─── updateNumber ─────────────────────────────────────────────────────────────
// PATCH /api/bulkvs-numbers/:id
// Body: { status, label, friendlyName, forwardTo, voicemailUrl, enableRecording }
exports.updateNumber = async (req, res) => {
  try {
    const { BulkvsNumber } = getModels(req.tenantDb);
    const { status, label, friendlyName, forwardTo, voicemailUrl, enableRecording } = req.body;
    const update = {};
    if (status !== undefined) update.status = status;
    if (label !== undefined) update.label = label;
    if (friendlyName !== undefined) update.friendlyName = friendlyName;
    if (forwardTo !== undefined) update.forwardTo = forwardTo;
    if (voicemailUrl !== undefined) update.voicemailUrl = voicemailUrl;
    if (enableRecording !== undefined) update.enableRecording = enableRecording;

    const updated = await BulkvsNumber.findByIdAndUpdate(req.params.id, update, { new: true });
    if (!updated) return res.status(404).json({ message: 'Number not found.' });
    res.status(200).json({ message: 'Number updated.', number: updated });
  } catch (error) {
    console.error('[BulkVS] updateNumber error:', error.message);
    res.status(500).json({ message: 'Failed to update number.', error: error.message });
  }
};

// ─── toggleStatus ─────────────────────────────────────────────────────────────
// PATCH /api/bulkvs-numbers/:id/toggle
exports.toggleStatus = async (req, res) => {
  try {
    const { BulkvsNumber } = getModels(req.tenantDb);
    const num = await BulkvsNumber.findById(req.params.id);
    if (!num) return res.status(404).json({ message: 'Number not found.' });
    num.status = num.status === 'active' ? 'inactive' : 'active';
    await num.save();
    res.status(200).json({ message: `Number ${num.status}.`, number: num });
  } catch (error) {
    console.error('[BulkVS] toggleStatus error:', error.message);
    res.status(500).json({ message: 'Failed to toggle status.', error: error.message });
  }
};

// ─── deleteNumber ─────────────────────────────────────────────────────────────
exports.deleteNumber = async (req, res) => {
  try {
    const { BulkvsNumber } = getModels(req.tenantDb);
    await BulkvsNumber.findByIdAndDelete(req.params.id);
    res.status(200).json({ message: 'Number deleted.' });
  } catch (error) {
    console.error('[BulkVS] deleteNumber error:', error.message);
    res.status(500).json({ message: 'Failed to delete number.', error: error.message });
  }
};

// ─── deleteAll ────────────────────────────────────────────────────────────────
exports.deleteAll = async (req, res) => {
  try {
    const { BulkvsNumber } = getModels(req.tenantDb);
    const result = await BulkvsNumber.deleteMany({});
    res.status(200).json({ message: `Deleted ${result.deletedCount} number(s).` });
  } catch (error) {
    console.error('[BulkVS] deleteAll error:', error.message);
    res.status(500).json({ message: 'Failed to delete all numbers.', error: error.message });
  }
};

// ─── bulkToggle ───────────────────────────────────────────────────────────────
// POST /api/bulkvs-numbers/bulk-toggle
// Body: { ids: [...], status: 'active' | 'inactive' }
exports.bulkToggle = async (req, res) => {
  const { ids, status } = req.body;
  if (!ids || !Array.isArray(ids) || ids.length === 0)
    return res.status(400).json({ message: 'ids array is required.' });
  if (!['active', 'inactive'].includes(status))
    return res.status(400).json({ message: "status must be 'active' or 'inactive'." });
  try {
    const { BulkvsNumber } = getModels(req.tenantDb);
    await BulkvsNumber.updateMany({ _id: { $in: ids } }, { status });
    res.status(200).json({ message: `Set ${ids.length} number(s) to ${status}.` });
  } catch (error) {
    console.error('[BulkVS] bulkToggle error:', error.message);
    res.status(500).json({ message: 'Failed to update numbers.', error: error.message });
  }
};

// ─── exportNumbers ────────────────────────────────────────────────────────────
exports.exportNumbers = async (req, res) => {
  try {
    const { BulkvsNumber } = getModels(req.tenantDb);
    const numbers = await BulkvsNumber.find({ status: 'active' }).sort({ phoneNumber: 1 }).lean();
    if (numbers.length === 0) return res.status(204).send();

    const header = 'Phone Number,Label,Forward To,Status,Dial Count,Last Dialed,Imported At\n';
    const rows = numbers.map(n =>
      `"${n.phoneNumber}","${n.label || ''}","${n.forwardTo || ''}","${n.status}",${n.dialCount || 0},"${n.lastDialedAt ? new Date(n.lastDialedAt).toISOString() : ''}","${new Date(n.importedAt || n.createdAt).toISOString()}"`
    ).join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="bulkvs_numbers.csv"');
    res.status(200).send(header + rows);
  } catch (error) {
    console.error('[BulkVS] exportNumbers error:', error.message);
    res.status(500).json({ message: 'Failed to export numbers.', error: error.message });
  }
};

// ─── getActiveCallerIds ───────────────────────────────────────────────────────
// GET /api/bulkvs-numbers/caller-ids
// Returns only active numbers (minimal) for campaign dropdowns.
exports.getActiveCallerIds = async (req, res) => {
  try {
    const { BulkvsNumber } = getModels(req.tenantDb);
    const numbers = await BulkvsNumber
      .find({ status: 'active' }, 'phoneNumber label dialCount lastDialedAt')
      .sort({ dialCount: 1 })  // least-used first
      .lean();
    res.status(200).json({ callerIds: numbers });
  } catch (error) {
    console.error('[BulkVS] getActiveCallerIds error:', error.message);
    res.status(500).json({ message: 'Server error.', error: error.message });
  }
};

// ─── getForwardingConfig ──────────────────────────────────────────────────────
// GET /api/bulkvs-numbers/forwarding-config
// Returns global forwarding config + label list + per-forwardTo breakdown.
exports.getForwardingConfig = async (req, res) => {
  try {
    const { BulkvsNumber, Setting } = getModels(req.tenantDb);
    const [setting, labels, breakdown] = await Promise.all([
      Setting.findOne({}, 'bulkvsDefaultForwardTo bulkvsDefaultRecording').lean(),
      BulkvsNumber.distinct('label'),
      BulkvsNumber.aggregate([
        { $group: { _id: '$forwardTo', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
    ]);
    res.status(200).json({
      globalForwardTo: setting?.bulkvsDefaultForwardTo || '',
      globalRecording: setting?.bulkvsDefaultRecording || false,
      labels: labels.filter(Boolean),
      forwardingBreakdown: breakdown,
    });
  } catch (error) {
    console.error('[BulkVS] getForwardingConfig error:', error.message);
    res.status(500).json({ message: 'Server error.', error: error.message });
  }
};

// ─── setForwardingAll ─────────────────────────────────────────────────────────
// POST /api/bulkvs-numbers/set-forwarding-all
// Body: { forwardTo, enableRecording, label? }
//
// Sets forwardTo for ALL BulkVS numbers (or those matching optional label/batch)
// AND saves a global fallback in tenant Setting so inbound calls always work
// even when the exact dialled number isn't found in DB.
exports.setForwardingAll = async (req, res) => {
  const { forwardTo, enableRecording, label } = req.body;
  if (!forwardTo || !forwardTo.trim())
    return res.status(400).json({ message: 'forwardTo is required (E.164 e.g. +12345678900).' });

  try {
    const { BulkvsNumber, Setting } = getModels(req.tenantDb);

    const filter = {};
    if (label && label.trim()) filter.label = label.trim();

    const update = { forwardTo: forwardTo.trim() };
    if (enableRecording !== undefined) update.enableRecording = !!enableRecording;

    const result = await BulkvsNumber.updateMany(filter, update);

    // Save global fallback — inbound calls work even before individual lookup
    await Setting.updateOne(
      {},
      { $set: { bulkvsDefaultForwardTo: forwardTo.trim(), bulkvsDefaultRecording: !!enableRecording } },
      { upsert: true }
    );

    const scope = label ? `label "${label}"` : 'all numbers';
    res.status(200).json({
      message: `Forwarding set to ${forwardTo.trim()} on ${result.modifiedCount} number(s) (${scope}). Global fallback also updated.`,
      updated: result.modifiedCount,
    });
  } catch (error) {
    console.error('[BulkVS] setForwardingAll error:', error.message);
    res.status(500).json({ message: 'Failed to set forwarding.', error: error.message });
  }
};

// ─── inboundCallTwiml ─────────────────────────────────────────────────────────
// GET|POST /api/bulkvs-numbers/inbound-voice?tenantId=<adminId>
// @access  PUBLIC — Twilio calls this URL when someone dials a BulkVS number
//                   via the BYOC trunk.
//
// Configure on Twilio BYOC Trunk → Voice Configuration → A call comes in:
//   https://your-server.com/api/bulkvs-numbers/inbound-voice?tenantId=<adminId>
//
// Twilio POST body fields:
//   Called    = BulkVS number that was dialled (E.164)
//   To        = same as Called in BYOC
//   From      = caller's number
//   CallSid   = unique call ID
//
// Lookup priority:
//   1. Exact match on Called → use that number's forwardTo
//   2. Global fallback in tenant Setting.bulkvsDefaultForwardTo
//   3. Any active BulkVS number with forwardTo set (last resort)
exports.inboundCallTwiml = async (req, res) => {
  res.type('text/xml');

  const tenantId = req.query.tenantId;

  // Twilio sends 'Called' for the dialled number in BYOC context
  const rawCalled = req.body.Called || req.body.To || req.query.number || '';
  // Strip any SIP URI wrapping that BYOC trunks may include
  const dialledNumber = rawCalled
    .replace(/^<(.+)>$/, '$1')          // strip angle brackets
    .replace(/^sip:([^@]+)@.*$/, '$1')  // strip SIP domain
    .trim();

  console.log(`[BulkVS Inbound] tenantId=${tenantId} Called=${dialledNumber} From=${req.body.From || '?'}`);

  const badResponse = (msg) => {
    console.warn('[BulkVS Inbound] ' + msg);
    return res.send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="alice">Sorry, this number is not currently configured for forwarding. Please try again later.</Say>
  <Hangup/>
</Response>`);
  };

  if (!tenantId) return badResponse('No tenantId in URL. Configure your BYOC trunk voice URL with ?tenantId=<adminId>');

  try {
    const tenantDb = getTenantDb(tenantId);
    const { BulkvsNumber, Setting, InboundCallLog } = getModels(tenantDb);

    let finalForwardTo = null;
    let finalEnableRecording = false;
    let finalVoicemailUrl = '';
    let matchType = '';

    // ── Priority 1: exact match on the dialled BulkVS number ─────────────────
    if (dialledNumber) {
      const record = await BulkvsNumber.findOne({ phoneNumber: dialledNumber }).lean();
      if (record && record.forwardTo) {
        finalForwardTo = record.forwardTo;
        finalEnableRecording = record.enableRecording;
        finalVoicemailUrl = record.voicemailUrl;
        matchType = 'Exact Match';
      }
    }

    // ── Priority 2: global fallback in tenant Settings ────────────────────────
    if (!finalForwardTo) {
      const setting = await Setting.findOne({}).lean();
      if (setting?.bulkvsDefaultForwardTo) {
        finalForwardTo = setting.bulkvsDefaultForwardTo;
        finalEnableRecording = setting.bulkvsDefaultRecording;
        matchType = 'Global Fallback';
      }
    }

    // ── Priority 3: any active number with forwardTo ──────────────────────────
    if (!finalForwardTo) {
      const anyRecord = await BulkvsNumber.findOne({ status: 'active', forwardTo: { $nin: [null, ''] } }).lean();
      if (anyRecord) {
        finalForwardTo = anyRecord.forwardTo;
        finalEnableRecording = anyRecord.enableRecording;
        finalVoicemailUrl = anyRecord.voicemailUrl;
        matchType = 'Any Active Record';
      }
    }

    const fromNumber = req.body.From || 'Unknown';
    const callSid = req.body.CallSid || '';

    if (!finalForwardTo) {
      // Log the failed call
      await InboundCallLog.create({
        from: fromNumber, to: dialledNumber, forwardedTo: null,
        callSid, status: 'no-setting',
      }).catch(err => console.error('[BulkVS Inbound] Failed to log call:', err.message));

      return badResponse(`No forwarding configured for ${dialledNumber}. Set a global forwarding number in BulkVS Numbers → Forwarding Settings.`);
    }

    console.log(`[BulkVS Inbound] Forwarding ${fromNumber} → ${finalForwardTo} via ${matchType}`);

    // Log the successful forwarding
    await InboundCallLog.create({
      from: fromNumber, to: dialledNumber, forwardedTo: finalForwardTo,
      callSid, status: 'forwarded',
    }).catch(err => console.error('[BulkVS Inbound] Failed to log forwarded call:', err.message));

    return res.send(buildForwardTwiml(req, tenantId, dialledNumber, {
      forwardTo: finalForwardTo,
      enableRecording: finalEnableRecording,
      voicemailUrl: finalVoicemailUrl
    }));
  } catch (error) {
    console.error('[BulkVS Inbound] Error:', error.message);
    return badResponse('Server error processing inbound call.');
  }
};

// ── buildForwardTwiml ─────────────────────────────────────────────────────────
function buildForwardTwiml(req, tenantId, dialledNumber, record) {
  // [Hydrogen 4] Original: const baseUrl = process.env.TWILIO_WEBHOOK_BASE_URL || process.env.PUBLIC_URL || 'https://byocdialer.nksny.com';
  const baseUrl = process.env.TWILIO_WEBHOOK_BASE_URL || process.env.PUBLIC_URL || 'https://novadial.nksny.com';
  const callSid = req.body.CallSid || '';
  const fromNumber = req.body.From || 'Unknown';

  const statusCallbackUrl =
    `${baseUrl}/api/inbound/status-callback` +
    `?tenantId=${encodeURIComponent(tenantId)}` +
    `&CallSid=${encodeURIComponent(callSid)}` +
    `&forwardedTo=${encodeURIComponent(record.forwardTo)}` +
    `&from=${encodeURIComponent(fromNumber)}` +
    `&to=${encodeURIComponent(dialledNumber)}`;

  const recordingAttr = record.enableRecording ? 'record="record-from-answer" ' : '';
  const dialAttrs = `${recordingAttr}timeout="30" action="${statusCallbackUrl}" method="POST" callerId="${dialledNumber}"`;

  const afterDial = record.voicemailUrl
    ? `<Play>${record.voicemailUrl}</Play><Hangup/>`
    : `<Say voice="alice">Sorry, no one is available right now. Please try again later.</Say><Hangup/>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Dial ${dialAttrs}>
    <Number>${record.forwardTo}</Number>
  </Dial>
  ${afterDial}
</Response>`;
}
