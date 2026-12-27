/**
 * Agent Simulator Service for SaaS Dialer
 * File: server/services/agentSimulatorService.js
 * 
 * Handles all API communication between the Dialer and Agent Simulator platform.
 * Supports multi-tenant MongoDB instances via getModels(tenantDb).
 */

const axios = require('axios');
const crypto = require('crypto');

/**
 * Build a tamper-proof signed webhook URL for Twilio -> VoiceAgent redirects.
 */
const buildSignedAiWebhookUrl = ({ cfg, routePath, params = {} }) => {
    const cleanPath = routePath.startsWith('/') ? routePath : `/${routePath}`;
    const dialerTs = String(Date.now());
    const dialerSig = crypto
        .createHmac('sha256', cfg.apiKey)
        .update(`${cleanPath}|${dialerTs}`)
        .digest('hex');

    const search = new URLSearchParams({
        apiKey: cfg.apiKey,
        dialerTs,
        dialerSig,
    });
    for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') {
            search.set(k, String(v));
        }
    }
    return `${cfg.baseUrl}${cleanPath}?${search.toString()}`;
};

/**
 * Request an AI-generated SMS reply (or appointment booking) from VoiceAgent.
 */
const requestAiSmsReply = async ({ tenantDb, from, to, body, agentId, threadHistory = [] }) => {
    const config = await getAgentSimulatorConfig(tenantDb);
    if (!config) {
        throw new Error('Agent Simulator is not enabled or configured for this account.');
    }

    const res = await axios.post(
        `${config.baseUrl}/api/twilio/dialer-sms`,
        { from, to, body, agentId, threadHistory },
        {
            headers: {
                'X-Api-Key': config.apiKey,
                'Content-Type': 'application/json',
            },
            timeout: 15000,
        }
    );
    return res.data;
};

/**
 * Request an AI Voice Turn (opening greeting or speech response) for non-Twilio carriers (Plivo).
 */
const requestAiVoiceTurn = async ({ tenantDb, callSid, agentId, campaignId, from, to, speechText = '', isOpening = false }) => {
    const config = await getAgentSimulatorConfig(tenantDb);
    if (!config) {
        throw new Error('Agent Simulator is not enabled or configured for this account.');
    }

    const res = await axios.post(
        `${config.baseUrl}/api/twilio/voice-turn`,
        { callSid, agentId, campaignId, from, to, speechText, isOpening },
        {
            headers: {
                'X-Api-Key': config.apiKey,
                'Content-Type': 'application/json',
            },
            timeout: 15000,
        }
    );
    return res.data;
};

/**
 * Notify VoiceAgent when a dialer campaign/AI call completes, fails, or hangs up.
 */
const notifyDialerCallEnded = async ({ tenantDb, callSid, status, duration, campaignId }) => {
    try {
        const config = await getAgentSimulatorConfig(tenantDb);
        if (!config || !callSid) return null;
        const res = await axios.post(
            `${config.baseUrl}/api/twilio/dialer-call-ended`,
            { callSid, status, duration, campaignId },
            {
                headers: {
                    'X-Api-Key': config.apiKey,
                    'Content-Type': 'application/json',
                },
                timeout: 8000,
            }
        );
        return res.data;
    } catch (err) {
        console.warn('[AgentSimulatorService] notifyDialerCallEnded warning:', err.message);
        return null;
    }
};

/**
 * Retrieves the Agent Simulator settings for a specific tenant database.
 * @param {Object} tenantDb - Mongoose connection for the tenant
 * @returns {Promise<{baseUrl: string, apiKey: string, isEnabled: boolean}|null>}
 */
const getAgentSimulatorConfig = async (tenantDb) => {
    try {
        const { getModels } = require('../models/tenantModels');
        const { Setting } = getModels(tenantDb);
        const setting = await Setting.findOne();
        
        if (!setting || !setting.agentSimulator || !setting.agentSimulator.isEnabled) {
            return null;
        }

        const baseUrl = (setting.agentSimulator.baseUrl || '').trim().replace(/\/+$/, '');
        const apiKey = (setting.agentSimulator.apiKey || '').trim();

        if (!baseUrl || !apiKey) {
            return null;
        }

        return { baseUrl, apiKey, isEnabled: true };
    } catch (error) {
        console.error('[AgentSimulatorService] Error getting tenant config:', error.message);
        return null;
    }
};

/**
 * Fetch available AI agents from Agent Simulator for this tenant.
 * @param {Object} tenantDb - Mongoose connection for the tenant
 * @returns {Promise<Array>} List of agent objects
 */
const getAgents = async (tenantDb) => {
    const config = await getAgentSimulatorConfig(tenantDb);
    if (!config) {
        return [];
    }

    try {
        const response = await axios.get(`${config.baseUrl}/api/v1/agents`, {
            headers: {
                'X-Api-Key': config.apiKey,
                'Content-Type': 'application/json'
            },
            timeout: 8000
        });

        if (Array.isArray(response.data)) {
            return response.data;
        }
        if (response.data && Array.isArray(response.data.agents)) {
            return response.data.agents;
        }
        return [];
    } catch (error) {
        console.error('[AgentSimulatorService] Error fetching agents:', error.response?.data || error.message);
        throw new Error(error.response?.data?.message || error.message || 'Failed to fetch AI agents from Agent Simulator');
    }
};

/**
 * Test the connection and API Key with Agent Simulator.
 * @param {string} baseUrl - Agent Simulator URL (e.g. http://localhost:5000 or https://your-domain.com)
 * @param {string} apiKey - Tenant X-Api-Key
 * @returns {Promise<{success: boolean, message: string, agentCount: number}>}
 */
const testConnection = async (baseUrl, apiKey) => {
    const cleanUrl = (baseUrl || '').trim().replace(/\/+$/, '');
    const cleanKey = (apiKey || '').trim();

    if (!cleanUrl) throw new Error('Base URL is required');
    if (!cleanKey) throw new Error('API Key is required');

    try {
        const response = await axios.get(`${cleanUrl}/api/v1/agents`, {
            headers: {
                'X-Api-Key': cleanKey,
                'Content-Type': 'application/json'
            },
            timeout: 7000
        });

        const list = Array.isArray(response.data) ? response.data : (response.data?.agents || []);
        return {
            success: true,
            message: `Connected successfully! Found ${list.length} configured AI agent(s).`,
            agentCount: list.length
        };
    } catch (error) {
        const errMsg = error.response?.data?.message || error.message || 'Unable to connect to Agent Simulator';
        return {
            success: false,
            message: `Connection failed: ${errMsg}`,
            agentCount: 0
        };
    }
};

module.exports = {
    getAgentSimulatorConfig,
    getAgents,
    testConnection,
    buildSignedAiWebhookUrl,
    requestAiSmsReply,
    requestAiVoiceTurn,
    notifyDialerCallEnded,
};
