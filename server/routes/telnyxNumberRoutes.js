// server/routes/telnyxNumberRoutes.js
const express = require('express');
const router  = express.Router();

const { protect }          = require('../middleware/authMiddleware');
const { tenantMiddleware } = require('../middleware/tenantMiddleware');
const ctrl                 = require('../controllers/telnyxNumberController');

// All routes require auth + tenant context
router.use(protect, tenantMiddleware);

// GET  /api/telnyx-numbers          — list all saved numbers
router.get('/',          ctrl.getTelnyxNumbers);
// POST /api/telnyx-numbers          — add a number manually
router.post('/',         ctrl.addTelnyxNumber);
// POST /api/telnyx-numbers/sync     — pull numbers from Telnyx API
router.post('/sync',     ctrl.syncTelnyxNumbers);
// PATCH /api/telnyx-numbers/:id     — update number settings
router.patch('/:id',     ctrl.updateTelnyxNumber);
// DELETE /api/telnyx-numbers/:id    — remove number
router.delete('/:id',    ctrl.deleteTelnyxNumber);

module.exports = router;
