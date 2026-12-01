// server/controllers/dncController.js
//
// All queries are now scoped to the authenticated admin's tenant database via
// req.tenantDb (set by tenantMiddleware). No global model imports needed.

'use strict';

const { getModels } = require('../models/tenantModels');
const { parse } = require('csv-parse');
const fs   = require('fs');
const path = require('path');

// ─── getContacts ──────────────────────────────────────────────────────────────
exports.getContacts = async (req, res) => {
  try {
    const { DNCContact } = getModels(req.tenantDb);
    const { page = 1, limit = 10, search = '', startDate, endDate } = req.query;
    const query = {};

    if (search) {
      // $text uses the text index on (name, phone, email) — O(log N) vs $regex O(N)
      query.$text = { $search: search };
    }

    if (startDate && endDate) {
      query.dateAdded = {
        $gte: new Date(startDate),
        $lte: new Date(endDate),
      };
    }

    const [contacts, totalContacts] = await Promise.all([
      DNCContact.find(query)
        .sort(search ? { score: { $meta: 'textScore' } } : { dateAdded: -1 })
        .skip((page - 1) * limit)
        .limit(Number(limit))
        .lean(),
      DNCContact.countDocuments(query),
    ]);

    res.status(200).json({
      success: true,
      data: contacts,
      totalContacts,
      currentPage: Number(page),
      totalPages: Math.ceil(totalContacts / limit),
    });
  } catch (error) {
    console.error('[DNC] getContacts error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
};

// ─── createContact ────────────────────────────────────────────────────────────
exports.createContact = async (req, res) => {
  try {
    const { DNCContact } = getModels(req.tenantDb);
    const contact = await DNCContact.create(req.body);
    res.status(201).json({ success: true, data: contact });
  } catch (error) {
    console.error('[DNC] createContact error:', error);
    res.status(400).json({ success: false, error: error.message });
  }
};

// ─── updateContact ────────────────────────────────────────────────────────────
exports.updateContact = async (req, res) => {
  try {
    const { DNCContact } = getModels(req.tenantDb);
    const contact = await DNCContact.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true,
    });
    if (!contact) return res.status(404).json({ success: false, error: 'Contact not found' });
    res.status(200).json({ success: true, data: contact });
  } catch (error) {
    console.error('[DNC] updateContact error:', error);
    res.status(400).json({ success: false, error: error.message });
  }
};

// ─── deleteContact ────────────────────────────────────────────────────────────
exports.deleteContact = async (req, res) => {
  try {
    const { DNCContact } = getModels(req.tenantDb);
    const contact = await DNCContact.findByIdAndDelete(req.params.id);
    if (!contact) return res.status(404).json({ success: false, error: 'Contact not found' });
    res.status(200).json({ success: true, data: {} });
  } catch (error) {
    console.error('[DNC] deleteContact error:', error);
    res.status(400).json({ success: false, error: error.message });
  }
};

// ─── importContacts ───────────────────────────────────────────────────────────
// POST /api/dnc/import
//
// What this does:
//  1. Parses CSV with smart header detection (any column order, any naming)
//  2. Upserts each phone into DNCContact → no duplicate key errors
//  3. Deletes any contacts with the same phone from the Contact collection
//     → "move to DNC" behaviour
//
// Supported CSV formats:
//  - DNC format:     name, phone, email, reason
//  - Contacts export: FIRSTNAME, LASTNAME, PHONE1, PHONE2, PHONE3, ...
//  - Any format with a recognisable phone column
// ─────────────────────────────────────────────────────────────────────────────
exports.importContacts = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No file uploaded' });
    }

    const { DNCContact, Contact } = getModels(req.tenantDb);

    const filePath = path.resolve(req.file.path);
    if (!fs.existsSync(filePath)) {
      return res.status(400).json({ success: false, error: `File not found: ${filePath}` });
    }

    const rows   = [];  // raw parsed rows
    const errors = [];

    // ── Step 1: Parse CSV ──────────────────────────────────────────────────
    await new Promise((resolve, reject) => {
      const parser = parse({
        delimiter:        ',',
        trim:             true,
        skip_empty_lines: true,
      });

      parser.on('readable', function () {
        let record;
        while ((record = parser.read()) !== null) {
          rows.push(record);
        }
      });

      parser.on('error', reject);
      parser.on('end',   resolve);

      fs.createReadStream(filePath).pipe(parser);
    });

    // Always clean up the temp file immediately after reading
    try { fs.unlinkSync(filePath); } catch (e) {
      console.warn('[DNC] Failed to delete temp file:', e.message);
    }

    if (rows.length < 2) {
      return res.status(400).json({ success: false, error: 'CSV file is empty or has no data rows.' });
    }

    // ── Step 2: Smart header detection ────────────────────────────────────
    // Detect column indices by matching header names case-insensitively.
    // This handles both DNC format (name, phone) and contact export format
    // (FIRSTNAME, LASTNAME, PHONE1, PHONE2, PHONE3, etc.)
    const headers = rows[0].map(h => h.toLowerCase().trim());

    const findCol = (...candidates) => {
      for (const c of candidates) {
        const i = headers.findIndex(h => h.includes(c));
        if (i !== -1) return i;
      }
      return -1;
    };

    const colName   = findCol('name', 'firstname', 'first');
    const colLast   = findCol('lastname', 'last');          // may be -1
    const colPhone  = findCol('phone1', 'phone');           // prefer phone1
    const colPhone2 = findCol('phone2');
    const colPhone3 = findCol('phone3');
    const colEmail  = findCol('email');
    const colReason = findCol('reason');

    if (colPhone === -1) {
      return res.status(400).json({
        success: false,
        error: 'CSV must have a phone column (e.g. "phone", "phone1", "PHONE1").',
      });
    }

    // ── Step 3: Build records from data rows ──────────────────────────────
    const dncRecords = [];
    const allPhones  = new Set(); // to deduplicate within the file itself

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];

      // Build full name from name + optional lastname columns
      let name = colName !== -1 ? (row[colName] || '').trim() : '';
      if (colLast !== -1 && row[colLast]) {
        name = `${name} ${row[colLast].trim()}`.trim();
      }
      if (!name) name = 'Unknown';

      const email  = colEmail  !== -1 ? (row[colEmail]  || '').trim() : '';
      const reason = colReason !== -1 ? (row[colReason] || '').trim() : 'CSV Import';

      // Collect all phone columns — phone1, phone2, phone3
      const phoneCols = [colPhone, colPhone2, colPhone3].filter(c => c !== -1);
      for (const col of phoneCols) {
        const rawPhone = (row[col] || '').trim();
        if (!rawPhone) continue;

        // Normalise: strip non-digit chars, keep leading +
        const phone = rawPhone.replace(/[^+\d]/g, '');
        if (!phone || phone.length < 7) {
          errors.push(`Row ${i + 1}: skipped invalid phone "${rawPhone}"`);
          continue;
        }

        if (allPhones.has(phone)) continue; // skip within-file duplicates
        allPhones.add(phone);

        dncRecords.push({ name, phone, email, reason });
      }
    }

    if (dncRecords.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No valid phone numbers found in the CSV file.',
        parseErrors: errors,
      });
    }

    // ── Step 4: Upsert into DNCContact (no duplicate errors) ──────────────
    // updateOne with upsert: if phone exists → update name/email/reason
    //                        if phone is new → insert
    const bulkOps = dncRecords.map(({ name, phone, email, reason }) => ({
      updateOne: {
        filter: { phone },
        update: { $set: { name, email, reason, dateAdded: new Date() } },
        upsert: true,
      },
    }));

    const bulkResult = await DNCContact.bulkWrite(bulkOps, { ordered: false });

    const totalInserted = bulkResult.upsertedCount  || 0;
    const totalUpdated  = bulkResult.modifiedCount  || 0;

    // ── Step 5: Delete matching phones from Contact collection ─────────────
    // This is the "move to DNC" step — contacts that are now on the DNC list
    // should be removed from the active contact pool so they aren't dialled.
    const phones = dncRecords.map(r => r.phone);

    // Contact phones are stored across phone1, phone2, phone3 fields
    const contactDeleteResult = await Contact.deleteMany({
      $or: [
        { phone1: { $in: phones } },
        { phone2: { $in: phones } },
        { phone3: { $in: phones } },
      ],
    });

    console.log(`[DNC] Import complete: ${totalInserted} new, ${totalUpdated} updated, ${contactDeleteResult.deletedCount} contacts removed`);

    return res.status(201).json({
      success:        true,
      totalImported:  totalInserted + totalUpdated,
      newlyAdded:     totalInserted,
      alreadyOnDnc:   totalUpdated,
      contactsRemoved: contactDeleteResult.deletedCount,
      parseErrors:    errors.length > 0 ? errors : undefined,
      message: `${totalInserted} new numbers added to DNC, ${totalUpdated} updated, ${contactDeleteResult.deletedCount} contacts removed from contact list.`,
    });

  } catch (error) {
    console.error('[DNC] importContacts error:', error);
    res.status(500).json({ success: false, error: `Server error: ${error.message}` });
  }
};

// ─── exportContacts ───────────────────────────────────────────────────────────

exports.exportContacts = async (req, res) => {
  try {
    const { DNCContact } = getModels(req.tenantDb);
    const contacts = await DNCContact.find().lean();

    const csvContent = [
      ['Name', 'Phone', 'Email', 'Date Added', 'Reason'],
      ...contacts.map(c => [
        `"${(c.name  || '').replace(/"/g, '""')}"`,
        c.phone,
        c.email ? `"${c.email.replace(/"/g, '""')}"` : '',
        c.dateAdded ? c.dateAdded.toISOString().split('T')[0] : '',
        c.reason ? `"${c.reason.replace(/"/g, '""')}"` : '',
      ]),
    ]
      .map(row => row.join(','))
      .join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=dnc-list.csv');
    res.status(200).send(csvContent);
  } catch (error) {
    console.error('[DNC] exportContacts error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
};