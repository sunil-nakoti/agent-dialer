/**
 * Express Route for Agent Simulator Integration
 * File: server/routes/agentSimRoutes.js
 * 
 * Provides API endpoints for:
 * 1. Testing Agent Simulator connection
 * 2. Saving Agent Simulator credentials per tenant
 * 3. Fetching available AI agents for campaign / inbound setup
 */

const express = require('express');
const router = express.Router();
// [Hydrogen 4] Added tenantMiddleware so req.tenantDb is properly resolved instead of getTenantDb(req)
const { protect } = require('../middleware/authMiddleware');
const { tenantMiddleware } = require('../middleware/tenantMiddleware');
// const { getTenantDb } = require('../db/connectionManager');
// [Hydrogen 4] Exact Services/ case for Linux compatibility (Original: require('../services/agentSimulatorService'))
const { getAgents, testConnection, getAgentSimulatorConfig } = require('../Services/agentSimulatorService');
const { getModels } = require('../models/tenantModels');

/**
 * @route   GET /api/agentsim/status
 * @desc    Get current Agent Simulator connection status for this tenant
 * @access  Private (Tenant Admin)
 */
// [Hydrogen 4] Added tenantMiddleware & switched getTenantDb(req) -> req.tenantDb
router.get('/status', protect, tenantMiddleware, async (req, res) => {
    try {
        // const tenantDb = getTenantDb(req);
        const tenantDb = req.tenantDb;
        const { Setting } = getModels(tenantDb);
        const setting = await Setting.findOne();

        const agentSim = setting?.agentSimulator || {};
        const isConfigured = !!(agentSim.baseUrl && agentSim.apiKey);

        res.json({
            isEnabled: agentSim.isEnabled || false,
            isConfigured,
            baseUrl: agentSim.baseUrl || '',
            agentLimit: agentSim.agentLimit || 5,
            smsAutoReplyEnabled: agentSim.smsAutoReplyEnabled || false,
            smsAgentId: agentSim.smsAgentId || '',
            maskedApiKey: agentSim.apiKey ? `••••••••${agentSim.apiKey.slice(-4)}` : ''
        });
    } catch (error) {
        console.error('[AgentSimRoutes] Status error:', error);
        res.status(500).json({ error: error.message });
    }
});

/**
 * @route   GET /api/agentsim/agents
 * @desc    List available AI agents from Agent Simulator
 * @access  Private (Tenant Admin)
 */
// [Hydrogen 4] Added tenantMiddleware & switched getTenantDb(req) -> req.tenantDb
router.get('/agents', protect, tenantMiddleware, async (req, res) => {
    try {
        // const tenantDb = getTenantDb(req);
        const tenantDb = req.tenantDb;
        const agents = await getAgents(tenantDb);
        res.json(agents);
    } catch (error) {
        console.error('[AgentSimRoutes] Fetch agents error:', error);
        res.status(500).json({ error: error.message });
    }
});

/**
 * @route   POST /api/agentsim/test
 * @desc    Test connection using provided credentials before saving
 * @access  Private (Tenant Admin)
 */
// [Hydrogen 4] Added tenantMiddleware & fallback to stored masked apiKey when testing saved settings
router.post('/test', protect, tenantMiddleware, async (req, res) => {
    try {
        // const { baseUrl, apiKey } = req.body;
        // const result = await testConnection(baseUrl, apiKey);
        const { baseUrl, apiKey } = req.body;
        const { Setting } = getModels(req.tenantDb);
        const existing = await Setting.findOne();
        const effectiveUrl = (baseUrl || existing?.agentSimulator?.baseUrl || '').trim();
        const isMasked = !apiKey || apiKey.startsWith('••••');
        const effectiveKey = isMasked ? (existing?.agentSimulator?.apiKey || '') : apiKey.trim();
        const result = await testConnection(effectiveUrl, effectiveKey);
        if (!result.success) {
            return res.status(400).json(result);
        }
        res.json(result);
    } catch (error) {
        console.error('[AgentSimRoutes] Test error:', error);
        res.status(400).json({ success: false, message: error.message, agentCount: 0 });
    }
});

/**
 * @route   POST /api/agentsim/settings
 * @desc    Save Agent Simulator settings for this tenant
 * @access  Private (Tenant Admin)
 */
// [Hydrogen 4] Added tenantMiddleware & switched getTenantDb(req) -> req.tenantDb
router.post('/settings', protect, tenantMiddleware, async (req, res) => {
    try {
        // const tenantDb = getTenantDb(req);
        const tenantDb = req.tenantDb;
        const { Setting } = getModels(tenantDb);
        const { baseUrl, apiKey, isEnabled, agentLimit, smsAutoReplyEnabled, smsAgentId } = req.body;

        const updateData = {
            'agentSimulator.baseUrl': (baseUrl || '').trim(),
            'agentSimulator.isEnabled': isEnabled !== undefined ? isEnabled : true,
            'agentSimulator.agentLimit': agentLimit || 5,
            ...(smsAutoReplyEnabled !== undefined ? { 'agentSimulator.smsAutoReplyEnabled': Boolean(smsAutoReplyEnabled) } : {}),
            ...(smsAgentId !== undefined ? { 'agentSimulator.smsAgentId': String(smsAgentId || '').trim() } : {}),
        };

        // Only update API key if a new one was entered (not the masked placeholder)
        if (apiKey && !apiKey.startsWith('••••••••')) {
            updateData['agentSimulator.apiKey'] = apiKey.trim();
        }

        const setting = await Setting.findOneAndUpdate(
            {},
            { $set: updateData },
            { new: true, upsert: true }
        );

        res.json({
            success: true,
            message: 'Agent Simulator settings saved successfully!',
            settings: {
                isEnabled: setting.agentSimulator?.isEnabled,
                baseUrl: setting.agentSimulator?.baseUrl,
                agentLimit: setting.agentSimulator?.agentLimit
            }
        });
    } catch (error) {
        console.error('[AgentSimRoutes] Save settings error:', error);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
