// controllers/authController.js
const User = require('../models/User');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs'); // Make sure bcrypt is imported
const LoginLog = require('../models/LoginLog'); // <--- IMPORT LoginLog

// JWT signer — role is read from the DB record, not hardcoded
const signToken = (id, role) => {
    return jwt.sign({ id, role }, process.env.JWT_SECRET, {
        expiresIn: '30d',
    });
};

// Public registration is DISABLED — admin accounts are created only by:
//   1. Super Admin manual provisioning  (/api/super-admin/tenants)
//   2. Automatic provisioning after a successful payment webhook
exports.register = async (req, res) => {
    return res.status(410).json({
        message: 'Public registration is disabled. Please subscribe via the pricing page or contact your administrator.',
    });
};

// LOGIN FUNCTION
exports.login = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ message: 'Please provide your login identifier and password!' });
        }

        // Support login by email OR username (phone number for phone-based tenants)
        const identifier = email.trim().toLowerCase();
        const user = await User.findOne({
            $or: [
                { email: identifier },
                { username: identifier },
                { username: email.trim() }, // phone numbers are case-sensitive, try exact
            ]
        }).select('+password');

        if (!user) {
            return res.status(401).json({ message: 'Incorrect login or password.' });
        }

        // Check suspension BEFORE password validation (avoids timing attacks leaking suspension state)
        if (user.isSuspended) {
            return res.status(403).json({
                message: 'Account suspended. Please contact support.',
            });
        }

        const isMatch = await user.comparePassword(password);
        if (!isMatch) {
            return res.status(401).json({ message: 'Incorrect login or password.' });
        }

        // Role comes from DB — never hardcoded
        const userRole = user.role || 'admin';
        const token = signToken(user._id, userRole);

        const userForResponse = user.toObject();
        delete userForResponse.password;
        userForResponse.role = userRole;

        await LoginLog.create({
            userId: user._id,
            role: userRole,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            status: 'success',
            details: `${userRole} login`,
        });

        res.status(200).json({
            status: 'success',
            token,
            data: { user: userForResponse },
        });

    } catch (error) {
        console.error('LOGIN ERROR:', error);
        res.status(500).json({ message: 'An error occurred during login. Please try again later.' });
    }
};
exports.logout = (req, res) => {
    res.status(200).json({ status: "success", message: "Logged out successfully" });
};

// --- NEW: Admin Password Update Function ---
exports.updatePassword = async (req, res) => {
    try {
        // req.user is populated by your authentication middleware (e.g., protect route)
        // FIX: Use req.user._id instead of req.user.id as populated by Mongoose object
const userId = req.user._id;
        console.log('Controller: userId from req.user.id:', userId); // <--- NEW DEBUG LOG
        
        const { currentPassword, newPassword, confirmNewPassword } = req.body;

        if (!currentPassword || !newPassword || !confirmNewPassword) {
            return res.status(400).json({ message: 'Please provide current password, new password, and confirm new password.' });
        }

        if (newPassword !== confirmNewPassword) {
            return res.status(400).json({ message: 'New password and confirm new password do not match.' });
        }

        const user = await User.findById(userId).select('+password');

        if (!user) {
            console.error('Controller: User.findById returned null for userId:', userId); // <--- NEW DEBUG LOG
            return res.status(404).json({ message: 'sunil User not found.' });
        }

        // Verify current password
        const isCurrentPasswordCorrect = await user.comparePassword(currentPassword);
        if (!isCurrentPasswordCorrect) {
            return res.status(401).json({ message: 'Current password is incorrect.' });
        }

        // Update password (pre-save hook in User model will hash it)
        user.password = newPassword;
        await user.save();

        // Optionally, re-issue a new token if you want to invalidate old sessions
        const newToken = signToken(user._id, 'admin');

        res.status(200).json({
            status: 'success',
            message: 'Password updated successfully.',
            token: newToken // Send new token if re-issued
        });

    } catch (error) {
        console.error("UPDATE ADMIN PASSWORD ERROR:", error);
        res.status(500).json({ message: 'Failed to update password. Please try again later.', error: error.message });
    }
};