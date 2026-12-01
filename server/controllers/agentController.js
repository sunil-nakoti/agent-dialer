// server/controllers/agentController.js
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  AGENT CONTROLLER  (Multi-Tenant)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//
//  Key design decisions:
//
//  1. Agent documents live in the TENANT DB (tenant_<adminId>).
//
//  2. A root-DB AgentAuth index (models/AgentAuth.js) stores:
//       { email, passwordHash, tenantId, agentId }
//     This allows loginAgent to resolve the tenant without a JWT.
//
//  3. JWT payload for agents: { id, role: 'agent', tenantId }
//     The protect middleware uses decoded.tenantId to look the agent up
//     in the correct tenant DB on every subsequent authenticated request.
//
//  4. When an agent is CREATED:   write to both tenant DB + AgentAuth index
//  5. When a password changes:    update both tenant Agent + AgentAuth index
//  6. When an agent is DELETED:   remove from both tenant DB + AgentAuth index
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

'use strict';

const bcrypt    = require('bcryptjs');
const jwt       = require('jsonwebtoken');
const AgentAuth = require('../models/AgentAuth');  // Root DB auth index
const LoginLog  = require('../models/LoginLog');    // Root DB login audit log
const { getModels }   = require('../models/tenantModels');
const { getTenantDb } = require('../db/connectionManager');

// ─── JWT helper ───────────────────────────────────────────────────────────────
/**
 * Sign a JWT for an agent.
 * tenantId is the owning admin's _id — REQUIRED for multi-tenant agent auth.
 */
const generateAgentToken = (agentId, tenantId) => {
  return jwt.sign(
    { id: agentId, role: 'agent', tenantId },
    process.env.JWT_SECRET,
    { expiresIn: '1d' }
  );
};

// ─── loginAgent ───────────────────────────────────────────────────────────────
// @route   POST /api/agents/login
// @access  Public
exports.loginAgent = async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ message: 'Please enter both email and password.' });
  }

  try {
    // Step 1: Find the auth index record in the root DB by email
    const authRecord = await AgentAuth.findOne({ email: email.toLowerCase() }).select('+passwordHash');

    if (!authRecord) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    // Step 2: Compare password against the hashed copy in the root DB index
    const isMatch = await bcrypt.compare(password, authRecord.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    // Step 3: Get the full agent document from the tenant DB
    const tenantDb = getTenantDb(authRecord.tenantId);
    const { Agent } = getModels(tenantDb);
    const agent = await Agent.findById(authRecord.agentId).select('-password');

    if (!agent) {
      // Auth record exists but full agent doc is missing — data inconsistency
      console.error(`[AgentAuth] Agent ${authRecord.agentId} found in root index but missing in tenant DB ${authRecord.tenantId}`);
      return res.status(401).json({ message: 'Agent account not found. Please contact your administrator.' });
    }

    // Step 4: Issue JWT with tenantId embedded
    const token = generateAgentToken(agent._id, authRecord.tenantId);

    const agentForResponse = agent.toObject();
    agentForResponse.role     = 'agent';
    agentForResponse.tenantId = authRecord.tenantId;

    // Step 5: Log the successful login to root DB
    await LoginLog.create({
      userId:    agent._id,
      role:      'agent',
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      status:    'success',
      details:   'Agent successful login',
    }).catch(err => console.error('[AgentAuth] Failed to write LoginLog:', err.message));

    res.status(200).json({ ...agentForResponse, token });
  } catch (error) {
    console.error('[AgentAuth] loginAgent error:', error);
    res.status(500).json({ message: 'Server error during agent login.', error: error.message });
  }
};

// ─── getAgents ────────────────────────────────────────────────────────────────
// @route   GET /api/agents
// @access  Private (admin — sees agents in their own tenant DB)
exports.getAgents = async (req, res) => {
  try {
    const { Agent } = getModels(req.tenantDb);
    const agents = await Agent.find().select('-password').sort({ createdAt: -1 });
    res.status(200).json({ message: 'Agents retrieved successfully.', agents });
  } catch (error) {
    console.error('[Agent] getAgents error:', error.message);
    res.status(500).json({ message: 'Server error while fetching agents.', error: error.message });
  }
};

// ─── createAgent ──────────────────────────────────────────────────────────────
// @route   POST /api/agents
// @access  Private (admin only)
//
// Writes to:
//   1. Tenant DB — full Agent document
//   2. Root DB   — AgentAuth index (email, passwordHash, tenantId, agentId)
exports.createAgent = async (req, res) => {
  const { firstName, lastName, email, password } = req.body;

  if (!firstName || !lastName || !email || !password) {
    return res.status(400).json({
      message: 'Validation failed',
      errors: ['First name, last name, email, and password are required.'],
    });
  }

  try {
    // ── 0. Enforce agent limit set by Super Admin ─────────────────────────────
    const User = require('../models/User');
    const adminUser = await User.findById(req.tenantId).select('limits').lean();
    const maxAgents = adminUser?.limits?.maxAgents ?? Infinity;

    const { Agent } = getModels(req.tenantDb);
    const currentCount = await Agent.countDocuments();
    if (currentCount >= maxAgents) {
      return res.status(403).json({
        message: `Agent limit reached (${maxAgents} agents). Please contact your Super Admin to increase your limit.`,
      });
    }

    // ── 1. Create Agent in tenant DB ─────────────────────────────────────────
    const agent = await Agent.create({ firstName, lastName, email, password });

    // ── 2. Sync to root DB AgentAuth index ───────────────────────────────────
    // The tenant schema's pre-save hook hashes agent.password before saving,
    // so we read the hash back from the persisted document.
    const savedAgent = await Agent.findById(agent._id).select('+password');
    const passwordHash = savedAgent.password; // already bcrypt-hashed by pre-save hook

    await AgentAuth.create({
      email:        email.toLowerCase(),
      passwordHash,
      tenantId:     req.tenantId, // set by tenantMiddleware
      agentId:      agent._id,
    });

    const agentResponse = agent.toObject();
    delete agentResponse.password;

    res.status(201).json({ message: 'Agent created successfully!', agent: agentResponse });
  } catch (error) {
    console.error('[Agent] createAgent error:', error.message);
    if (error.code === 11000) {
      return res.status(400).json({
        message: 'Validation Error',
        errors: ['An agent with this email already exists.'],
      });
    }
    if (error.name === 'ValidationError') {
      const errors = Object.values(error.errors).map(e => e.message);
      return res.status(400).json({ message: 'Validation Error', errors });
    }
    res.status(500).json({ message: 'Server error while creating agent.', error: error.message });
  }
};


// ─── updateAgent ──────────────────────────────────────────────────────────────
// @route   PUT /api/agents/:id
// @access  Private
exports.updateAgent = async (req, res) => {
  const { id } = req.params;
  const {
    firstName, lastName, email, password,
    phone, dob, addressLine1, addressLine2,
    state, country, language, dateFormat,
  } = req.body;

  try {
    const { Agent } = getModels(req.tenantDb);

    const updateData = {
      firstName, lastName, email, phone, dob,
      addressLine1, addressLine2, state, country,
      language, dateFormat, updatedAt: Date.now(),
    };

    // Remove undefined fields so Mongoose doesn't overwrite with undefined
    Object.keys(updateData).forEach(k => updateData[k] === undefined && delete updateData[k]);

    // If password is being changed, add it — pre-save hook will hash it
    if (password) updateData.password = password;

    const agent = await Agent.findByIdAndUpdate(id, updateData, {
      new: true, runValidators: true,
    }).select('-password');

    if (!agent) return res.status(404).json({ message: 'Agent not found.' });

    // If password changed, sync the new hash to the root DB AgentAuth index
    if (password) {
      const freshAgent = await Agent.findById(id).select('+password');
      if (freshAgent) {
        await AgentAuth.updateOne(
          { agentId: id },
          { passwordHash: freshAgent.password }
        );
      }
    }

    // If email changed, sync to AgentAuth index
    if (email) {
      await AgentAuth.updateOne(
        { agentId: id },
        { email: email.toLowerCase() }
      );
    }

    res.status(200).json({ message: 'Agent updated successfully!', agent });
  } catch (error) {
    console.error('[Agent] updateAgent error:', error.message);
    if (error.code === 11000) {
      return res.status(400).json({ message: 'Validation Error', errors: ['An agent with this email already exists.'] });
    }
    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: 'Validation Error', errors: Object.values(error.errors).map(e => e.message) });
    }
    res.status(500).json({ message: 'Server error while updating agent.', error: error.message });
  }
};

// ─── deleteAgent ──────────────────────────────────────────────────────────────
// @route   DELETE /api/agents/:id
// @access  Private
exports.deleteAgent = async (req, res) => {
  const { id } = req.params;

  try {
    const { Agent } = getModels(req.tenantDb);

    const agent = await Agent.findByIdAndDelete(id);
    if (!agent) return res.status(404).json({ message: 'Agent not found.' });

    // Clean up root DB auth index — prevents orphaned login records
    await AgentAuth.deleteOne({ agentId: id })
      .catch(err => console.error('[Agent] Failed to delete AgentAuth index for agentId', id, err.message));

    res.status(200).json({ message: 'Agent deleted successfully!' });
  } catch (error) {
    console.error('[Agent] deleteAgent error:', error.message);
    res.status(500).json({ message: 'Server error while deleting agent.', error: error.message });
  }
};

// ─── resetAgentPassword ───────────────────────────────────────────────────────
// @route   POST /api/agents/:id/reset-password
// @access  Private (admin resets any agent password — no current password required)
// Body:    { password? }  — omit to auto-generate a 12-char secure password
exports.resetAgentPassword = async (req, res) => {
  try {
    const { id } = req.params;
    const { password: custom } = req.body || {};

    // Generate a secure password if none provided
    const newPassword = custom || Array.from({ length: 12 }, () =>
      'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$'[
        Math.floor(Math.random() * 58)
      ]
    ).join('');

    const { Agent } = getModels(req.tenantDb);
    const agent = await Agent.findById(id).select('+password');
    if (!agent) return res.status(404).json({ message: 'Agent not found.' });

    // Update tenant DB — pre-save hook hashes it
    agent.password = newPassword;
    await agent.save();

    // Sync the new hash to the root AgentAuth index
    const fresh = await Agent.findById(id).select('+password');
    if (fresh) {
      await AgentAuth.updateOne({ agentId: id }, { passwordHash: fresh.password });
    }

    res.json({
      message:     'Agent password reset successfully.',
      agentId:     id,
      email:       agent.email,
      newPassword, // Return plaintext so admin can copy and share it
    });
  } catch (err) {
    console.error('[Agent] resetAgentPassword error:', err.message);
    res.status(500).json({ message: 'Failed to reset agent password.', error: err.message });
  }
};

// ─── updateAgentPassword ──────────────────────────────────────────────────────
// @route   POST /api/agents/change-password
// @access  Private (agent changes their own password)
exports.updateAgentPassword = async (req, res) => {
  try {
    const agentId = req.user._id;
    const { currentPassword, newPassword, confirmNewPassword } = req.body;

    if (!currentPassword || !newPassword || !confirmNewPassword) {
      return res.status(400).json({ message: 'Please provide current password, new password, and confirm new password.' });
    }

    if (newPassword !== confirmNewPassword) {
      return res.status(400).json({ message: 'New password and confirm new password do not match.' });
    }

    const { Agent } = getModels(req.tenantDb);
    const agent = await Agent.findById(agentId).select('+password');

    if (!agent) return res.status(404).json({ message: 'Agent not found.' });

    const isCurrentPasswordCorrect = await bcrypt.compare(currentPassword, agent.password);
    if (!isCurrentPasswordCorrect) {
      return res.status(401).json({ message: 'Current password is incorrect.' });
    }

    // Update in tenant DB — pre-save hook hashes the new password
    agent.password = newPassword;
    await agent.save();

    // Sync new hash to root DB AgentAuth index
    const freshAgent = await Agent.findById(agentId).select('+password');
    if (freshAgent) {
      await AgentAuth.updateOne(
        { agentId },
        { passwordHash: freshAgent.password }
      );
    }

    // Re-issue token with same tenantId (doesn't change after password reset)
    const newToken = generateAgentToken(agentId, req.tenantId);

    res.status(200).json({
      status:  'success',
      message: 'Password updated successfully.',
      token:   newToken,
    });
  } catch (error) {
    console.error('[Agent] updateAgentPassword error:', error);
    res.status(500).json({ message: 'Failed to update password.', error: error.message });
  }
};

// ─── setAgentVolume ───────────────────────────────────────────────────────────
// @route   PATCH /api/agents/:id/volume
// @access  Private (admin only)
// Body: { volume: 0–100 }
exports.setAgentVolume = async (req, res) => {
  const { id } = req.params;
  const { volume } = req.body;

  const vol = parseInt(volume, 10);
  if (isNaN(vol) || vol < 0 || vol > 100) {
    return res.status(400).json({ message: 'volume must be a number between 0 and 100.' });
  }

  try {
    const { Agent } = getModels(req.tenantDb);
    const agent = await Agent.findByIdAndUpdate(id, { volume: vol }, { new: true }).select('-password');
    if (!agent) return res.status(404).json({ message: 'Agent not found.' });
    res.status(200).json({ message: 'Volume updated.', agent });
  } catch (err) {
    console.error('[Agent] setAgentVolume error:', err.message);
    res.status(500).json({ message: 'Server error.', error: err.message });
  }
};

// ─── setAllAgentsVolume ───────────────────────────────────────────────────────
// @route   PATCH /api/agents/volume/all
// @access  Private (admin only)
// Body: { volume: 0–100 }
exports.setAllAgentsVolume = async (req, res) => {
  const { volume } = req.body;

  const vol = parseInt(volume, 10);
  if (isNaN(vol) || vol < 0 || vol > 100) {
    return res.status(400).json({ message: 'volume must be a number between 0 and 100.' });
  }

  try {
    const { Agent } = getModels(req.tenantDb);
    const result = await Agent.updateMany({}, { volume: vol });
    res.status(200).json({ message: `Volume set to ${vol}% for all agents.`, updated: result.modifiedCount });
  } catch (err) {
    console.error('[Agent] setAllAgentsVolume error:', err.message);
    res.status(500).json({ message: 'Server error.', error: err.message });
  }
};