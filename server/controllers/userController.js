// server/controllers/userController.js
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  USER CONTROLLER  (Multi-Tenant)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//
//  getMe / updateMe:
//    - Admin  → reads/writes root DB  User model (imported directly)
//    - Agent  → reads/writes tenant DB Agent model (via req.tenantDb)
//
//  getLoginLogs:
//    - Always reads from root DB LoginLog — no tenant model needed
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

'use strict';

const User     = require('../models/User');     // Root DB — admins only
const LoginLog = require('../models/LoginLog'); // Root DB — all users
const { getModels } = require('../models/tenantModels');

// ─── getMe ────────────────────────────────────────────────────────────────────
// @route   GET /api/users/profile
// @access  Private
exports.getMe = async (req, res) => {
  try {
    const { _id: id, role } = req.user;

    if (!id || !role) {
      return res.status(400).json({ message: 'Authentication data (ID or Role) is missing.' });
    }

    let userProfile;

    if (role === 'admin') {
      // Admin profile lives in root DB
      userProfile = await User.findById(id).select('-password -__v');
    } else if (role === 'agent') {
      // Agent profile lives in tenant DB
      const { Agent } = getModels(req.tenantDb);
      userProfile = await Agent.findById(id).select('-password -__v');
    } else {
      return res.status(403).json({ message: 'Invalid user role.' });
    }

    if (!userProfile) {
      return res.status(404).json({ message: 'User profile not found.' });
    }

    res.status(200).json({
      status: 'success',
      data: { user: userProfile, role },
    });
  } catch (error) {
    console.error('[User] getMe error:', error.message);
    res.status(500).json({ message: 'Server error fetching user profile.', error: error.message });
  }
};

// ─── updateMe ─────────────────────────────────────────────────────────────────
// @route   PUT /api/users/profile
// @access  Private
exports.updateMe = async (req, res) => {
  try {
    const { _id: id, role } = req.user;

    if (!id || !role) {
      return res.status(400).json({ message: 'Authentication data (ID or Role) is missing.' });
    }

    const updateData = { ...req.body };
    const options    = { new: true, runValidators: true, select: '-password -__v' };
    let updatedUser;

    if (role === 'admin') {
      // ── Admin: root DB ──────────────────────────────────────────────────
      if (updateData.notifications && typeof updateData.notifications === 'object') {
        const current = await User.findById(id).select('notifications');
        updateData.notifications = {
          ...(current?.notifications?.toObject?.() || {}),
          ...updateData.notifications,
        };
      }

      if (updateData.email) {
        const exists = await User.findOne({ email: updateData.email, _id: { $ne: id } });
        if (exists) return res.status(400).json({ message: 'Email already in use by another admin.' });
      }

      updatedUser = await User.findByIdAndUpdate(id, updateData, options);

    } else if (role === 'agent') {
      // ── Agent: tenant DB ────────────────────────────────────────────────
      const { Agent } = getModels(req.tenantDb);

      if (updateData.notifications && typeof updateData.notifications === 'object') {
        const current = await Agent.findById(id).select('notifications');
        updateData.notifications = {
          ...(current?.notifications?.toObject?.() || {}),
          ...updateData.notifications,
        };
      }

      if (updateData.email) {
        const exists = await Agent.findOne({ email: updateData.email, _id: { $ne: id } });
        if (exists) return res.status(400).json({ message: 'Email already in use by another agent.' });
      }

      updatedUser = await Agent.findByIdAndUpdate(id, updateData, options);

    } else {
      return res.status(403).json({ message: 'Invalid user role.' });
    }

    if (!updatedUser) {
      return res.status(404).json({ message: 'User not found or update failed.' });
    }

    res.status(200).json({
      status: 'success',
      message: 'Profile updated successfully.',
      data: { user: updatedUser, role },
    });
  } catch (error) {
    console.error('[User] updateMe error:', error.message);
    if (error.name === 'ValidationError') {
      const messages = Object.values(error.errors).map(v => v.message);
      return res.status(400).json({ message: messages.join(', ') });
    }
    if (error.code === 11000) {
      return res.status(400).json({ message: 'A user with this email already exists.' });
    }
    res.status(500).json({ message: 'Server error updating user profile.', error: error.message });
  }
};

// ─── getLoginLogs ─────────────────────────────────────────────────────────────
// @route   GET /api/users/login-logs
// @access  Private
// LoginLog is always on the root DB — no tenant model needed
exports.getLoginLogs = async (req, res) => {
  try {
    const { _id: userId, role } = req.user;

    if (!userId || !role) {
      return res.status(400).json({ message: 'Authentication data is missing.' });
    }

    const loginLogs = await LoginLog
      .find({ userId, role })
      .sort({ timestamp: -1 })
      .limit(20);

    res.status(200).json({
      status: 'success',
      data: loginLogs,
      message: 'Login logs retrieved successfully.',
    });
  } catch (error) {
    console.error('[User] getLoginLogs error:', error.message);
    res.status(500).json({ message: 'Server error fetching login logs.', error: error.message });
  }
};
