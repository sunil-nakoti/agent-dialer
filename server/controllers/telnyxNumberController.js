// server/controllers/telnyxNumberController.js
// Manages Telnyx phone numbers (caller IDs) for a tenant.
'use strict';

const { getModels } = require('../models/tenantModels');
const { getTelnyxSettings } = require('../utils/telnyxService');

// ─── List saved Telnyx numbers ────────────────────────────────────────────────
exports.getTelnyxNumbers = async (req, res) => {
  try {
    const { TelnyxNumber } = getModels(req.tenantDb);
    let numbers = await TelnyxNumber.find({}).sort({ importedAt: -1 });
    if (numbers.length === 0) {
      try {
        const settings = await getTelnyxSettings(req.tenantDb);
        if (settings.apiKey) {
          const telnyx = require('telnyx')(settings.apiKey);
          const { data } = await telnyx.phoneNumbers.list({ page: { size: 250 } });
          if (data && data.length > 0) {
            for (const n of data) {
              if (n.phone_number) {
                await TelnyxNumber.findOneAndUpdate(
                  { phoneNumber: n.phone_number },
                  {
                    phoneNumber: n.phone_number,
                    friendlyName: n.tags?.[0] || '',
                    connectionId: n.connection_id || '',
                    status: 'active',
                  },
                  { upsert: true, setDefaultsOnInsert: true }
                );
              }
            }
            numbers = await TelnyxNumber.find({}).sort({ importedAt: -1 });
          }
        }
      } catch (autoErr) {
        // fail quietly
      }
    }
    res.json({ numbers });
  } catch (err) {
    res.status(500).json({ message: 'Failed to fetch Telnyx numbers.', error: err.message });
  }
};

// ─── Add a Telnyx number manually ────────────────────────────────────────────
exports.addTelnyxNumber = async (req, res) => {
  const { phoneNumber, friendlyName, connectionId } = req.body;
  if (!phoneNumber) return res.status(400).json({ message: 'phoneNumber is required.' });

  try {
    const { TelnyxNumber } = getModels(req.tenantDb);
    const num = await TelnyxNumber.create({
      phoneNumber: phoneNumber.trim(),
      friendlyName: friendlyName?.trim() || '',
      connectionId: connectionId?.trim() || '',
      status: 'active',
    });
    res.status(201).json({ message: 'Telnyx number added.', number: num });
  } catch (err) {
    if (err.code === 11000) return res.status(400).json({ message: 'This number already exists.' });
    res.status(500).json({ message: 'Failed to add Telnyx number.', error: err.message });
  }
};

// ─── Update Telnyx number ─────────────────────────────────────────────────────
exports.updateTelnyxNumber = async (req, res) => {
  const { id } = req.params;
  const { friendlyName, connectionId, forwardTo, enableRecording, status } = req.body;

  try {
    const { TelnyxNumber } = getModels(req.tenantDb);
    const num = await TelnyxNumber.findByIdAndUpdate(
      id,
      { friendlyName, connectionId, forwardTo, enableRecording, status },
      { new: true, runValidators: true }
    );
    if (!num) return res.status(404).json({ message: 'Number not found.' });
    res.json({ message: 'Updated.', number: num });
  } catch (err) {
    res.status(500).json({ message: 'Update failed.', error: err.message });
  }
};

// ─── Delete Telnyx number ─────────────────────────────────────────────────────
exports.deleteTelnyxNumber = async (req, res) => {
  try {
    const { TelnyxNumber } = getModels(req.tenantDb);
    const num = await TelnyxNumber.findByIdAndDelete(req.params.id);
    if (!num) return res.status(404).json({ message: 'Number not found.' });
    res.json({ message: 'Deleted.' });
  } catch (err) {
    res.status(500).json({ message: 'Delete failed.', error: err.message });
  }
};

// ─── Sync from Telnyx API (fetch your numbers from Telnyx portal) ──────────
exports.syncTelnyxNumbers = async (req, res) => {
  try {
    const settings = await getTelnyxSettings(req.tenantDb);
    if (!settings.apiKey) {
      return res.status(400).json({ message: 'Telnyx API key not configured. Go to Settings → Provider.' });
    }

    const telnyx = require('telnyx')(settings.apiKey);
    const { data: numbers } = await telnyx.phoneNumbers.list({ page: { size: 200 } });

    const { TelnyxNumber } = getModels(req.tenantDb);
    let added = 0, skipped = 0;

    for (const n of numbers) {
      const phoneNumber = n.phone_number;
      if (!phoneNumber) { skipped++; continue; }

      try {
        await TelnyxNumber.findOneAndUpdate(
          { phoneNumber },
          {
            phoneNumber,
            friendlyName: n.tags?.[0] || '',
            connectionId: n.connection_id || '',
            status: 'active',
          },
          { upsert: true, setDefaultsOnInsert: true }
        );
        added++;
      } catch { skipped++; }
    }

    res.json({
      message: `Sync complete. ${added} numbers imported/updated, ${skipped} skipped.`,
      total: numbers.length,
    });
  } catch (err) {
    console.error('[Telnyx] sync error:', err.message);
    res.status(500).json({ message: 'Sync failed. Check your Telnyx API key.', error: err.message });
  }
};
