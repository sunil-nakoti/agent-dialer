// server/routes/plivoNumberRoutes.js
const express = require('express');
const router = express.Router();

const { protect } = require('../middleware/authMiddleware');
const { tenantMiddleware } = require('../middleware/tenantMiddleware');
const ctrl = require('../controllers/plivoNumberController');

// All routes require auth + tenant context
router.use(protect, tenantMiddleware);

router.get('/', ctrl.getPlivoNumbers);
router.post('/', ctrl.addPlivoNumber);
router.post('/sync', ctrl.syncPlivoNumbers);
router.patch('/:id', ctrl.updatePlivoNumber);
router.delete('/:id', ctrl.deletePlivoNumber);

module.exports = router;
