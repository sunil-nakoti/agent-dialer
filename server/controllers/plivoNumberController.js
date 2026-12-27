// server/controllers/plivoNumberController.js
// Manages Plivo phone numbers (caller IDs) per tenant.
'use strict';

const { getModels } = require('../models/tenantModels');
const { getPlivoSettings, listPlivoNumbers } = require('../utils/plivoService');

// Normalize raw Plivo number string into E.164 ('+1...')
const toE164 = (raw) => {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('+')) return s;
  const digits = s.replace(/\D/g, '');
  return digits ? `+${digits}` : '';
};

// ─── List saved Plivo numbers ─────────────────────────────────────────────────
exports.getPlivoNumbers = async (req, res) => {
  try {
    const { PlivoNumber } = getModels(req.tenantDb);
    let numbers = await PlivoNumber.find({}).sort({ importedAt: -1 });
    if (numbers.length === 0) {
      try {
        const settings = await getPlivoSettings(req.tenantDb);
        if (settings.authId && settings.authToken) {
          const objs = await listPlivoNumbers(settings.authId, settings.authToken);
          for (const n of objs) {
            const phoneNumber = toE164(n.number);
            if (!phoneNumber) continue;
            await PlivoNumber.findOneAndUpdate(
              { phoneNumber },
              {
                phoneNumber,
                friendlyName: n.alias || '',
                appId: n.application ? String(n.application).split('/').filter(Boolean).pop() : '',
                smsEnabled: n.sms_enabled !== false,
                voiceEnabled: n.voice_enabled !== false,
                status: 'active',
              },
              { upsert: true, setDefaultsOnInsert: true }
            ).catch(() => {});
          }
          numbers = await PlivoNumber.find({}).sort({ importedAt: -1 });
        }
      } catch {
        // fail quietly if credentials are incomplete
      }
    }
    res.json({ numbers });
  } catch (err) {
    res.status(500).json({ message: 'Failed to fetch Plivo numbers.', error: err.message });
  }
};

// ─── Add a Plivo number manually ──────────────────────────────────────────────
exports.addPlivoNumber = async (req, res) => {
  const { phoneNumber, friendlyName, appId } = req.body;
  const normalized = toE164(phoneNumber);
  if (!normalized) return res.status(400).json({ message: 'phoneNumber is required in E.164 format.' });

  try {
    const { PlivoNumber } = getModels(req.tenantDb);
    const num = await PlivoNumber.create({
      phoneNumber: normalized,
      friendlyName: friendlyName?.trim() || '',
      appId: appId?.trim() || '',
      status: 'active',
    });
    res.status(201).json({ message: 'Plivo number added.', number: num });
  } catch (err) {
    if (err.code === 11000) return res.status(400).json({ message: 'This Plivo number already exists.' });
    res.status(500).json({ message: 'Failed to add Plivo number.', error: err.message });
  }
};

// ─── Update Plivo number ──────────────────────────────────────────────────────
exports.updatePlivoNumber = async (req, res) => {
  const { id } = req.params;
  const { friendlyName, appId, forwardTo, enableRecording, smsEnabled, voiceEnabled, status } = req.body;

  try {
    const { PlivoNumber } = getModels(req.tenantDb);
    const updates = {};
    if (friendlyName !== undefined) updates.friendlyName = friendlyName;
    if (appId !== undefined) updates.appId = appId;
    if (forwardTo !== undefined) updates.forwardTo = forwardTo;
    if (enableRecording !== undefined) updates.enableRecording = enableRecording;
    if (smsEnabled !== undefined) updates.smsEnabled = smsEnabled;
    if (voiceEnabled !== undefined) updates.voiceEnabled = voiceEnabled;
    if (status !== undefined) updates.status = status;

    const num = await PlivoNumber.findByIdAndUpdate(id, updates, { new: true, runValidators: true });
    if (!num) return res.status(404).json({ message: 'Number not found.' });
    res.json({ message: 'Updated.', number: num });
  } catch (err) {
    res.status(500).json({ message: 'Update failed.', error: err.message });
  }
};

// ─── Delete Plivo number ──────────────────────────────────────────────────────
exports.deletePlivoNumber = async (req, res) => {
  try {
    const { PlivoNumber } = getModels(req.tenantDb);
    const num = await PlivoNumber.findByIdAndDelete(req.params.id);
    if (!num) return res.status(404).json({ message: 'Number not found.' });
    res.json({ message: 'Deleted.' });
  } catch (err) {
    res.status(500).json({ message: 'Delete failed.', error: err.message });
  }
};

// ─── Sync from Plivo API (fetch numbers from Plivo console) ───────────────────
exports.syncPlivoNumbers = async (req, res) => {
  try {
    const settings = await getPlivoSettings(req.tenantDb);
    if (!settings.authId || !settings.authToken) {
      return res.status(400).json({ message: 'Plivo Auth ID and Auth Token not configured. Go to Settings → Provider.' });
    }

    const objs = await listPlivoNumbers(settings.authId, settings.authToken);
    const { PlivoNumber } = getModels(req.tenantDb);
    let added = 0, skipped = 0;

    for (const n of objs) {
      const phoneNumber = toE164(n.number);
      if (!phoneNumber) { skipped++; continue; }

      try {
        await PlivoNumber.findOneAndUpdate(
          { phoneNumber },
          {
            phoneNumber,
            friendlyName: n.alias || '',
            appId: n.application ? String(n.application).split('/').filter(Boolean).pop() : '',
            smsEnabled: n.sms_enabled !== false,
            voiceEnabled: n.voice_enabled !== false,
            status: 'active',
          },
          { upsert: true, setDefaultsOnInsert: true }
        );
        added++;
      } catch {
        skipped++;
      }
    }

    res.json({
      message: `Sync complete. ${added} Plivo number(s) imported/updated, ${skipped} skipped.`,
      total: objs.length,
    });
  } catch (err) {
    console.error('[Plivo] sync error:', err.response?.data || err.message);
    res.status(500).json({
      message: 'Sync failed. Check your Plivo Auth ID & Auth Token.',
      error: err.response?.data?.error || err.message,
    });
  }
};
