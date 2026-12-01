'use strict';

// Multi-tenant: all model access via req.tenantDb
const { getModels }  = require('../models/tenantModels');
const csv            = require('csv-parser');
const { Readable }   = require('stream');
const importQueue    = require('../utils/importQueue');


// Helper function for phone number validation and normalization
const normalizePhoneNumber = (phoneNumberString) => {
    if (!phoneNumberString) return null;

    const digitsOnly = phoneNumberString.replace(/\D/g, '');
    if (digitsOnly.length === 10) {
        return digitsOnly;
    }
    return null;
};

// ============================================================
// 📚 LEARNING: parseCSV — Preview Only (NOT full load)
// ============================================================
// PROBLEM BEFORE:
//   The old code did: results.push(data) for EVERY row.
//   A 1M-row CSV file could be 500MB+ in memory just for parsing preview.
//   Then it sent ALL of that back to the browser — huge bandwidth waste.
//
// FIX:
//   We only need the COLUMN NAMES and the FIRST 5 ROWS for the UI preview.
//   After 5 rows, we stop collecting data (but keep streaming to get all headers).
//   This keeps memory usage near zero regardless of file size.
// ============================================================
exports.parseCSV = async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ message: 'No file uploaded' });

        const previewRows = [];
        const columns     = new Set();
        const stream      = Readable.from(req.file.buffer);

        await new Promise((resolve, reject) => {
            stream.pipe(csv())
                .on('headers', (headers) => headers.forEach(h => columns.add(h)))
                .on('data', (data) => { if (previewRows.length < 5) previewRows.push(data); })
                .on('end', resolve)
                .on('error', reject);
        });

        return res.status(200).json({ columns: Array.from(columns), data: previewRows });
    } catch (error) {
        console.error('[Contact] parseCSV error:', error);
        return res.status(500).json({ message: 'Failed to parse CSV file', error: error.message });
    }
};

// ============================================================
// 📚 LEARNING: The Core Problem — Row-by-Row vs Batch Insert
// ============================================================
//
// OLD APPROACH (what was here before):
//   .on('data', async (data) => {
//       const contact = new Contact(data);
//       await contact.save();   ← ONE database call per row
//   })
//
//   For 1,000,000 rows:
//   → 1,000,000 TCP round-trips to MongoDB
//   → Each trip: ~2-5ms latency = 2000–5000 SECONDS total (33–83 minutes!)
//
// NEW APPROACH (what we use now):
//   Collect rows into a "batch" array.
//   When batch reaches 1000 rows → send ALL 1000 in ONE database call.
//
//   For 1,000,000 rows:
//   → 1,000 database calls (1M ÷ 1000 batch size)
//   → Each insertMany(1000 docs): ~10-20ms = 10–20 SECONDS total
//   → That's ~100x faster!
//
// ============================================================
// 📚 LEARNING: Why not use async inside .on('data')?  
// ============================================================
// The old code had: .on('data', async (data) => { await contact.save() })
// This is a SILENT BUG in Node.js streams!
//
// Streams are synchronous event emitters — they do NOT wait for async callbacks.
// So the stream fires 'data' events rapidly, each save() runs in parallel,
// potentially creating thousands of simultaneous DB connections.
// This crashes the server or MongoDB for large files.
//
// Our fix: .on('data') is now SYNCHRONOUS — it just pushes to an array.
// We do all async database work after collecting each batch.
// ============================================================

exports.importContacts = async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ message: 'No file uploaded' });

        const { Contact, ContactGroup } = getModels(req.tenantDb);
        const importConfig = JSON.parse(req.body.importConfig);
        const { mappings, groupInfo } = importConfig;

        let contactGroup;
        if (groupInfo.option === 'create' && groupInfo.newGroupName) {
            contactGroup = await new ContactGroup({ name: groupInfo.newGroupName, description: groupInfo.groupDescription || '', contacts: [] }).save();
        } else if (groupInfo.option === 'existing' && groupInfo.existingGroupId) {
            contactGroup = await ContactGroup.findById(groupInfo.existingGroupId);
            if (!contactGroup) return res.status(404).json({ message: 'Contact group not found' });
        }

        // --- Step 2: Setup batch processing variables ---

        // BATCH_SIZE = how many contacts to insert in one MongoDB call.
        // 1000 is a good sweet spot:
        //   - Too small (e.g. 10): too many round-trips, not much faster
        //   - Too large (e.g. 100,000): one batch takes too long, uses too much RAM
        const BATCH_SIZE = 1000;

        // pendingBatch holds rows we've parsed but not yet sent to MongoDB.
        // It resets to [] after each insertMany() call.
        let pendingBatch = [];

        // We track totals for the final response
        let totalImported = 0;
        const failedRecords = [];

        // allInsertedIds stores the MongoDB _id of each inserted contact.
        // We need these at the end to update the group's contact list.
        const allInsertedIds = [];

        // --- Step 3: Helper to flush (send) the current batch to MongoDB ---
        //
        // This function is called when either:
        //   a) pendingBatch reaches BATCH_SIZE (during streaming), or
        //   b) The stream ends and there are leftover rows in pendingBatch
        const flushBatch = async (batch) => {
            if (batch.length === 0) return;  // nothing to do

            try {
                // insertMany() sends ALL documents in ONE network call to MongoDB.
                // { ordered: false } means:
                //   - If one document fails validation, the rest STILL get inserted.
                //   - With { ordered: true } (the default), a single failure would
                //     stop the entire batch.
                const inserted = await Contact.insertMany(batch, { ordered: false });

                totalImported += inserted.length;

                // Collect the auto-generated _id from each inserted document
                // so we can link them to the group later
                inserted.forEach(doc => allInsertedIds.push(doc._id));

            } catch (err) {
                // insertMany with ordered:false can partially succeed.
                // err.insertedDocs = the ones that succeeded
                // err.writeErrors  = the ones that failed
                if (err.insertedDocs && err.insertedDocs.length > 0) {
                    totalImported += err.insertedDocs.length;
                    err.insertedDocs.forEach(doc => allInsertedIds.push(doc._id));
                }
                if (err.writeErrors && err.writeErrors.length > 0) {
                    err.writeErrors.forEach(writeErr => {
                        failedRecords.push({
                            data: writeErr.err?.op || {},
                            reason: writeErr.errmsg || 'Write error'
                        });
                    });
                }
            }
        };

        // --- Step 4: Stream the CSV and collect rows into batches ---
        const stream = Readable.from(req.file.buffer);

        // We wrap the streaming in a Promise so we can await it.
        // The Promise resolves when the 'end' event fires.
        await new Promise((resolve, reject) => {
            // batchPromises stores the in-flight insertMany() calls.
            // We wait for all of them at the end.
            const batchPromises = [];

            stream
                .pipe(csv())
                .on('data', (data) => {
                    // ─────────────────────────────────────────
                    // THIS IS NOW SYNCHRONOUS — no async/await here!
                    // We just build the contact object and push to pendingBatch.
                    // ─────────────────────────────────────────

                    const contactData = {};
                    let recordFailed = false;
                    let failReason = '';

                    // Map CSV columns to our Contact model fields
                    Object.keys(data).forEach(column => {
                        const mappedField = mappings[column];
                        if (mappedField && mappedField !== '') {
                            if (['phone1', 'phone2', 'phone3'].includes(mappedField)) {
                                const originalPhoneValue = data[column];
                                const normalizedPhone = normalizePhoneNumber(originalPhoneValue);

                                if (mappedField === 'phone1') {
                                    if (originalPhoneValue && !normalizedPhone) {
                                        recordFailed = true;
                                        failReason = `Invalid phone1 format: "${originalPhoneValue}"`;
                                    } else {
                                        contactData[mappedField] = normalizedPhone;
                                    }
                                } else {
                                    // phone2, phone3: invalid phone just becomes null (not fatal)
                                    contactData[mappedField] = normalizedPhone || null;
                                }
                            } else {
                                contactData[mappedField] = data[column];
                            }
                        }
                    });

                    // firstName is required — skip this row if missing
                    if (!contactData.firstName) {
                        recordFailed = true;
                        failReason = 'Missing required field: firstName';
                    }

                    if (recordFailed) {
                        failedRecords.push({ data, reason: failReason });
                        return;  // skip this row, move to next
                    }

                    // Attach group and defaults
                    contactData.isDNC = false;
                    contactData.groups = contactGroup ? [contactGroup._id] : [];

                    // Push the ready contact object into our pending batch
                    pendingBatch.push(contactData);

                    // ─────────────────────────────────────────
                    // BATCH FLUSH TRIGGER:
                    // Once we've collected BATCH_SIZE rows, fire insertMany()
                    // We capture the Promise in batchPromises[] so we can
                    // wait for all of them to finish at the end.
                    // ─────────────────────────────────────────
                    if (pendingBatch.length >= BATCH_SIZE) {
                        const batchToSend = pendingBatch;  // capture current batch
                        pendingBatch = [];                  // reset for next batch immediately
                        batchPromises.push(flushBatch(batchToSend));  // fire & continue
                    }
                })
                .on('end', async () => {
                    // Stream finished — but there may be a partial batch remaining
                    // (e.g. if total rows is not a multiple of BATCH_SIZE)
                    // Example: 1,005 rows → 1 full batch of 1000 + 1 leftover batch of 5
                    if (pendingBatch.length > 0) {
                        batchPromises.push(flushBatch(pendingBatch));
                        pendingBatch = [];
                    }

                    // Wait for ALL batch insert operations to complete before responding
                    await Promise.all(batchPromises);
                    resolve();
                })
                .on('error', reject);
        });

        // --- Step 5: Update the ContactGroup with all inserted contact IDs ---
        //
        // We do this AFTER all inserts are done.
        // We use $push with $each to add all IDs in one operation
        // instead of re-saving the entire group document.
        if (contactGroup && allInsertedIds.length > 0) {
            await ContactGroup.findByIdAndUpdate(
                contactGroup._id,
                { $push: { contacts: { $each: allInsertedIds } } }  // efficient bulk push
            );
        }

        // --- Step 6: Return the result summary ---
        return res.status(200).json({
            message: 'Import completed',
            total: totalImported + failedRecords.length,
            imported: totalImported,
            failed: failedRecords.length,
            failedRecords: failedRecords.length > 0 ? failedRecords : null
        });
    } catch (error) {
        console.error('Error importing contacts:', error);
        return res.status(500).json({ message: 'Failed to import contacts', error: error.message });
    }
};

exports.getDashboardStats = async (req, res) => {
    try {
        const { Contact, ContactGroup, DNCContact } = getModels(req.tenantDb);

        const dncDocs        = await DNCContact.find().select('phone').lean();
        const dncPhoneNumbers = dncDocs.map(d => d.phone).filter(Boolean);

        const [totalContacts, totalGroups, contactsWithEmail, contactsWithPhone, dncListCount] = await Promise.all([
            Contact.countDocuments(),
            ContactGroup.countDocuments(),
            Contact.countDocuments({ mailingAddress: { $regex: '@' } }),
            Contact.countDocuments({ $or: [{ phone1: { $ne: '' } }, { phone2: { $ne: '' } }, { phone3: { $ne: '' } }] }),
            Contact.countDocuments({ $or: [{ phone1: { $in: dncPhoneNumbers } }, { phone2: { $in: dncPhoneNumbers } }, { phone3: { $in: dncPhoneNumbers } }] }),
        ]);

        const avgContactsPerGroup = totalGroups > 0 ? Math.round(totalContacts / totalGroups) : 0;

        return res.status(200).json({ totalContacts, totalGroups, dncList: dncListCount, contactsWithEmail, contactsWithPhone, avgContactsPerGroup });
    } catch (error) {
        console.error('[Contact] getDashboardStats error:', error);
        return res.status(500).json({ message: 'Failed to fetch dashboard stats', error: error.message });
    }
};

exports.getContactGroups = async (req, res) => {
    try {
        const { ContactGroup } = getModels(req.tenantDb);
        const groups = await ContactGroup.aggregate([
            { $project: { _id: 1, name: 1, description: 1, createdAt: 1, updatedAt: 1, contactCount: { $size: '$contacts' } } }
        ]);
        return res.status(200).json(groups);
    } catch (error) {
        console.error('[Contact] getContactGroups error:', error);
        return res.status(500).json({ message: 'Failed to fetch contact groups', error: error.message });
    }
};

exports.getContactsByGroup = async (req, res) => {
    try {
        const { Contact } = getModels(req.tenantDb);
        const { groupId } = req.params;
        const limitInt = parseInt(req.query.limit) || 10;
        const pageInt  = parseInt(req.query.page)  || 1;
        const skip     = (pageInt - 1) * limitInt;

        const [totalContacts, contacts] = await Promise.all([
            Contact.countDocuments({ groups: groupId }),
            Contact.find({ groups: groupId }).skip(skip).limit(limitInt)
                .select('firstName lastName mailingAddress mailingCity mailingState mailingZip propertyAddress propertyCity propertyState propertyZip phone1 phone2 phone3 isDNC timeZone createdAt updatedAt'),
        ]);

        return res.status(200).json({ contacts, totalPages: Math.ceil(totalContacts / limitInt), currentPage: pageInt, totalContacts });
    } catch (error) {
        console.error('[Contact] getContactsByGroup error:', error);
        return res.status(500).json({ message: 'Failed to fetch contacts', error: error.message });
    }
};

// ============================================================
// 📚 LEARNING: Why $regex is Slow on Large Collections
// ============================================================
//
// OLD CODE used this pattern:
//   query.$or = [
//     { firstName: { $regex: search, $options: 'i' } },
//     { lastName:  { $regex: search, $options: 'i' } },
//     ... (8 more fields)
//   ]
//
// WHY IS THIS SLOW?
//   $regex with the 'i' (case-insensitive) option CANNOT use a normal index.
//   MongoDB must:
//     1. Load EVERY document from disk (1M reads)
//     2. Run a regex match on each document across 10 fields
//     3. Return matches
//
//   With 1M contacts, this is: 1,000,000 × 10 regex tests = 10M operations per search!
//   A typical search can take 5–30 seconds.
//
// ─────────────────────────────────────────────────────────────
//
// NEW CODE uses MongoDB's $text operator:
//   query = { $text: { $search: "john new york" } }
//
// WHY IS THIS FAST?
//   The $text operator uses the TEXT INDEX we created in Step 1.
//   MongoDB pre-builds an inverted index (like a dictionary) of every word
//   in firstName, lastName, mailingCity, mailingState, mailingAddress.
//
//   So searching "john" doesn't scan 1M documents —
//   it looks up "john" in the index and gets back matching IDs instantly.
//   This is the same technique Google uses for search.
//
// 📝 IMPORTANT NOTES about $text search:
//   - It's WORD-BASED, not character-based. "joh" won't match "john".
//     But "john new york" WILL find contacts named John in New York.
//   - It's CASE-INSENSITIVE automatically (no need for $options: 'i')
//   - It searches ALL indexed fields at once (firstName, lastName, city, state, address)
//   - { $meta: "textScore" } ranks results by relevance (best match first)
//
// ============================================================

exports.getAllContacts = async (req, res) => {
    try {
        const { Contact } = getModels(req.tenantDb);
        const page   = parseInt(req.query.page)  || 1;
        const limit  = parseInt(req.query.limit) || 10;
        const search = req.query.search;
        const skip   = (page - 1) * limit;

        let query       = {};
        let sortOptions = { createdAt: -1 };

        if (search && search.trim()) {
            query       = { $text: { $search: search.trim() } };
            sortOptions = { score: { $meta: 'textScore' } };
        }

        const selectFields = 'firstName lastName mailingAddress mailingCity mailingState mailingZip propertyAddress propertyCity propertyState propertyZip phone1 phone2 phone3 isDNC timeZone createdAt updatedAt';

        const [contacts, count] = await Promise.all([
            Contact.find(query)
                .select(search ? selectFields + ' score' : selectFields)
                .sort(sortOptions)
                .skip(skip)
                .limit(limit),
            Contact.countDocuments(query),
        ]);

        return res.status(200).json({ contacts, totalPages: Math.ceil(count / limit), currentPage: page, totalContacts: count });
    } catch (error) {
        console.error('[Contact] getAllContacts error:', error);
        return res.status(500).json({ message: 'Failed to fetch contacts', error: error.message });
    }
};

exports.deleteContact = async (req, res) => {
    try {
        const { Contact, ContactGroup } = getModels(req.tenantDb);
        const { contactId } = req.params;
        const contact = await Contact.findByIdAndDelete(contactId);
        if (!contact) return res.status(404).json({ message: 'Contact not found' });
        await ContactGroup.updateMany({ contacts: contactId }, { $pull: { contacts: contactId } });
        return res.status(200).json({ message: 'Contact deleted successfully', contactId });
    } catch (error) {
        console.error('[Contact] deleteContact error:', error);
        return res.status(500).json({ message: 'Failed to delete contact', error: error.message });
    }
};

exports.deleteGroup = async (req, res) => {
    try {
        const { Contact, ContactGroup } = getModels(req.tenantDb);
        const { groupId } = req.params;
        const group = await ContactGroup.findById(groupId);
        if (!group) return res.status(404).json({ message: 'Group not found' });
        await Contact.deleteMany({ groups: groupId });
        await ContactGroup.findByIdAndDelete(groupId);
        return res.status(200).json({ message: 'Group and associated contacts deleted successfully', groupId });
    } catch (error) {
        console.error('[Contact] deleteGroup error:', error);
        return res.status(500).json({ message: 'Failed to delete group', error: error.message });
    }
};

exports.createGroup = async (req, res) => {
    try {
        const { ContactGroup } = getModels(req.tenantDb);
        const { name, description } = req.body;
        if (!name) return res.status(400).json({ message: 'Group name is required' });
        const group = await new ContactGroup({ name, description: description || '', contacts: [] }).save();
        return res.status(201).json({ message: 'Group created successfully', group });
    } catch (error) {
        console.error('[Contact] createGroup error:', error);
        return res.status(500).json({ message: 'Failed to create group', error: error.message });
    }
};

// ============================================================
// 📚 LEARNING: The Async Job Queue Pattern
// ============================================================
//
// This is the two-endpoint pattern for long-running tasks:
//
//   POST /api/contacts/import-async
//     → Accepts the file, kicks off background work, returns jobId IMMEDIATELY
//     → Client gets a response in < 1 second (no timeout risk)
//
//   GET /api/contacts/import-status/:jobId
//     → Client polls this every 2 seconds
//     → Returns: { status, progress, total, imported, failed }
//     → When status === 'completed', frontend stops polling and shows results
//
// ============================================================
// ⚠️  KEY CONCEPT: setImmediate() — How Background Processing Works
// ============================================================
// Node.js is single-threaded. If the import takes 30 seconds and
// we didn't use setImmediate, it would block ALL other requests!
//
// setImmediate(fn) tells Node.js:
//   "Finish sending this HTTP response FIRST, then run fn() next tick"
//
// Timeline:
//   1. res.json({ jobId }) ← client gets this in < 1 second
//   2. HTTP response fully sent
//   3. setImmediate fires → background import starts
//
// The client never waits. It just polls for updates separately.
// ============================================================

exports.importContactsAsync = async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ message: 'No file uploaded' });

        // Capture tenantDb NOW (while req is alive) — setImmediate callback won't have req
        const tenantDb = req.tenantDb;
        const { Contact, ContactGroup } = getModels(tenantDb);

        const importConfig = JSON.parse(req.body.importConfig);
        const { mappings, groupInfo } = importConfig;

        let contactGroup;
        if (groupInfo.option === 'create' && groupInfo.newGroupName) {
            contactGroup = await new ContactGroup({ name: groupInfo.newGroupName, description: groupInfo.groupDescription || '', contacts: [] }).save();
        } else if (groupInfo.option === 'existing' && groupInfo.existingGroupId) {
            contactGroup = await ContactGroup.findById(groupInfo.existingGroupId);
            if (!contactGroup) return res.status(404).json({ message: 'Contact group not found' });
        }

        // Create the job entry in the queue — returns a unique jobId
        const jobId = importQueue.createJob();
        importQueue.updateJob(jobId, { status: 'processing' });

        // 🚀 RESPOND IMMEDIATELY — before any CSV processing starts
        // 202 Accepted = "I got your request and started working, check back soon"
        res.status(202).json({
            message: 'Import started. Poll /import-status/:jobId for progress.',
            jobId
        });

        // 🔄 START BACKGROUND WORK after the response is sent
        // setImmediate ensures the res.json() above completes first
        setImmediate(async () => {
            try {
                const BATCH_SIZE = 1000;
                let pendingBatch = [];
                let totalImported = 0;
                let totalProcessed = 0;
                const failedRecords = [];
                const allInsertedIds = [];

                // Flush batch to MongoDB + update job progress
                // NOTE: Uses Contact captured above from tenantDb — not a global import
                const flushBatch = async (batch) => {
                    if (batch.length === 0) return;
                    try {
                        const inserted = await Contact.insertMany(batch, { ordered: false });
                        totalImported += inserted.length;
                        inserted.forEach(doc => allInsertedIds.push(doc._id));
                    } catch (err) {
                        if (err.insertedDocs?.length > 0) {
                            totalImported += err.insertedDocs.length;
                            err.insertedDocs.forEach(doc => allInsertedIds.push(doc._id));
                        }
                        if (err.writeErrors?.length > 0) {
                            err.writeErrors.forEach(writeErr => {
                                failedRecords.push({ data: writeErr.err?.op || {}, reason: writeErr.errmsg || 'Write error' });
                            });
                        }
                    }
                    totalProcessed += batch.length;
                    importQueue.updateJob(jobId, { progress: totalProcessed, imported: totalImported, failed: failedRecords.length });
                };

                // Stream + batch process the CSV (same logic as importContacts)
                const stream = Readable.from(req.file.buffer);

                await new Promise((resolve, reject) => {
                    const batchPromises = [];

                    stream.pipe(csv())
                        .on('data', (data) => {
                            const contactData = {};
                            let recordFailed = false;
                            let failReason = '';

                            Object.keys(data).forEach(column => {
                                const mappedField = mappings[column];
                                if (mappedField && mappedField !== '') {
                                    if (['phone1', 'phone2', 'phone3'].includes(mappedField)) {
                                        const orig = data[column];
                                        const normalized = normalizePhoneNumber(orig);
                                        if (mappedField === 'phone1') {
                                            if (orig && !normalized) { recordFailed = true; failReason = `Invalid phone1: "${orig}"`; }
                                            else { contactData[mappedField] = normalized; }
                                        } else {
                                            contactData[mappedField] = normalized || null;
                                        }
                                    } else {
                                        contactData[mappedField] = data[column];
                                    }
                                }
                            });

                            if (!contactData.firstName) { recordFailed = true; failReason = 'Missing firstName'; }

                            if (recordFailed) { failedRecords.push({ data, reason: failReason }); return; }

                            contactData.isDNC = false;
                            contactData.groups = contactGroup ? [contactGroup._id] : [];
                            pendingBatch.push(contactData);

                            if (pendingBatch.length >= BATCH_SIZE) {
                                const batchToSend = pendingBatch;
                                pendingBatch = [];
                                batchPromises.push(flushBatch(batchToSend));
                            }
                        })
                        .on('end', async () => {
                            if (pendingBatch.length > 0) {
                                batchPromises.push(flushBatch(pendingBatch));
                                pendingBatch = [];
                            }
                            await Promise.all(batchPromises);
                            resolve();
                        })
                        .on('error', reject);
                });

                // Link all inserted contacts to the group
                if (contactGroup && allInsertedIds.length > 0) {
                    await ContactGroup.findByIdAndUpdate(
                        contactGroup._id,
                        { $push: { contacts: { $each: allInsertedIds } } }
                    );
                }

                // ✅ Mark job as done — next poll from frontend will see 'completed'
                importQueue.completeJob(jobId, {
                    total: totalImported + failedRecords.length,
                    imported: totalImported,
                    failed: failedRecords.length,
                    failedRecords,
                });

            } catch (bgError) {
                console.error(`[ImportAsync] Background job ${jobId} crashed:`, bgError);
                importQueue.failJob(jobId, bgError.message);
            }
        }); // end setImmediate

    } catch (error) {
        console.error('Error starting async import:', error);
        return res.status(500).json({ message: 'Failed to start import', error: error.message });
    }
};

// ─────────────────────────────────────────────────────────────
// getImportStatus — The polling endpoint
// GET /api/contacts/import-status/:jobId
//
// Lightweight: just reads from in-memory Map — no DB queries.
// The frontend calls this every 2 seconds to update its progress bar.
// ─────────────────────────────────────────────────────────────
exports.getImportStatus = (req, res) => {
    const { jobId } = req.params;
    const job = importQueue.getJob(jobId);

    if (!job) {
        return res.status(404).json({ message: 'Job not found or expired' });
    }

    // Calculate 0–100% for the frontend progress bar
    const percent = job.total > 0 ? Math.round((job.progress / job.total) * 100) : 0;

    return res.status(200).json({
        jobId,
        status: job.status,      // 'pending' | 'processing' | 'completed' | 'failed'
        progress: job.progress,    // rows processed so far
        total: job.total,       // total rows (known once streaming starts)
        percent,                      // 0–100 for progress bar
        imported: job.imported,    // rows successfully saved
        failed: job.failed,      // rows that failed validation
        startedAt: job.startedAt,
        completedAt: job.completedAt,
        error: job.error,
        failedRecords: job.status === 'completed' ? job.failedRecords : [],
    });
};
