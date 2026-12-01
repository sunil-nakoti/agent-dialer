// server/routes/followUpRoutes.js
const express = require('express');
const router  = express.Router();
const { protect }          = require('../middleware/authMiddleware');
const { tenantMiddleware } = require('../middleware/tenantMiddleware');
const {
  scheduleFollowUp,
  listFollowUps,
  listMissed,
  updateFollowUp,
} = require('../controllers/followUpController');

router.post('/',         protect, tenantMiddleware, scheduleFollowUp);
router.get('/',          protect, tenantMiddleware, listFollowUps);
router.get('/missed',    protect, tenantMiddleware, listMissed);
router.patch('/:id',     protect, tenantMiddleware, updateFollowUp);

module.exports = router;
