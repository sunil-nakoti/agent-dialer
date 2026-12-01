// server/routes/agentRoutes.js
const express = require('express');
const {
  getAgents,
  createAgent,
  updateAgent,
  deleteAgent,
  loginAgent,
  updateAgentPassword,
  resetAgentPassword,
  setAgentVolume,
  setAllAgentsVolume,
} = require('../controllers/agentController');
const { protect } = require('../middleware/authMiddleware');
const { tenantMiddleware } = require('../middleware/tenantMiddleware');

const router = express.Router();

// ── Public ─────────────────────────────────────────────────────────────────
router.post('/login', loginAgent);

// ── Volume controls (admin only) — MUST come before /:id routes ────────────
router.patch('/volume/all', protect, tenantMiddleware, setAllAgentsVolume);

// ── Protected (admin manages agents in their tenant DB) ────────────────────
router.route('/')
  .get(protect, tenantMiddleware, getAgents)
  .post(protect, tenantMiddleware, createAgent);

router.route('/:id')
  .put(protect, tenantMiddleware, updateAgent)
  .delete(protect, tenantMiddleware, deleteAgent);

// Admin resets an agent's password (no current password required)
router.post('/:id/reset-password', protect, tenantMiddleware, resetAgentPassword);

// Admin sets individual agent volume
router.patch('/:id/volume', protect, tenantMiddleware, setAgentVolume);

// Agent changes own password — agent is authenticated and tenantMiddleware resolves their DB
router.post('/change-password', protect, tenantMiddleware, updateAgentPassword);

module.exports = router;