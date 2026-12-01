const express = require('express');
const router  = express.Router();

const { protect }           = require('../middleware/authMiddleware');
const { tenantMiddleware }  = require('../middleware/tenantMiddleware');
const ctrl                  = require('../controllers/bulkvsNumberController');

// ── PUBLIC route — Twilio BYOC trunk calls this URL when a BulkVS number receives an inbound call.
//    No auth required (Twilio cannot send a JWT).
//    Configure this on your Twilio BYOC Trunk → Voice Configuration:
//      https://your-server.com/api/bulkvs-numbers/inbound-voice?tenantId=<adminId>
router.get('/inbound-voice',  ctrl.inboundCallTwiml); // GET from Twilio
router.post('/inbound-voice', ctrl.inboundCallTwiml); // POST fallback

// ── All routes below require auth + tenant context ───────────────────────────
router.use(protect, tenantMiddleware);

// ── List / stats ──────────────────────────────────────────────────────────────
router.get('/',                   ctrl.getNumbers);          // GET  /api/bulkvs-numbers
router.get('/caller-ids',         ctrl.getActiveCallerIds);  // GET  /api/bulkvs-numbers/caller-ids
router.get('/export',             ctrl.exportNumbers);       // GET  /api/bulkvs-numbers/export
router.get('/forwarding-config',  ctrl.getForwardingConfig); // GET  /api/bulkvs-numbers/forwarding-config

// ── Import ────────────────────────────────────────────────────────────────────
router.post('/import',            ctrl.importNumbers);       // POST /api/bulkvs-numbers/import

// ── Forwarding ────────────────────────────────────────────────────────────────
router.post('/set-forwarding-all', ctrl.setForwardingAll);   // POST /api/bulkvs-numbers/set-forwarding-all

// ── Bulk actions ──────────────────────────────────────────────────────────────
router.post('/bulk-toggle',       ctrl.bulkToggle);          // POST /api/bulkvs-numbers/bulk-toggle
router.delete('/all',             ctrl.deleteAll);            // DELETE /api/bulkvs-numbers/all

// ── Single number CRUD ────────────────────────────────────────────────────────
router.patch('/:id/toggle',       ctrl.toggleStatus);        // PATCH /api/bulkvs-numbers/:id/toggle
router.patch('/:id',              ctrl.updateNumber);        // PATCH /api/bulkvs-numbers/:id
router.delete('/:id',             ctrl.deleteNumber);        // DELETE /api/bulkvs-numbers/:id

module.exports = router;
