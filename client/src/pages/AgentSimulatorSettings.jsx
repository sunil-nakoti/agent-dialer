import React, { useState, useEffect } from 'react';
// [Hydrogen 4] Replaced raw axios (which hit Vite :5173 without proxy) with apiClient pointing to VITE_BACKEND_URL (:5050)
// import axios from 'axios';
import apiClient from '@/utils/apiClient';

/**
 * AgentSimulatorSettings Page
 * 
 * Add this view or tab in your Dialer's Tenant Admin Settings.
 * Allows client admins to connect their specific Agent Simulator instance and API key.
 */
const AgentSimulatorSettings = () => {
    // [Hydrogen 4] Default to production VoiceAgent URL (was http://localhost:5000)
    const [baseUrl, setBaseUrl] = useState('https://voiceagent.nksny.com');
    const [apiKey, setApiKey] = useState('');
    const [isEnabled, setIsEnabled] = useState(false);
    const [agentLimit, setAgentLimit] = useState(5);
    const [loading, setLoading] = useState(false);
    const [testing, setTesting] = useState(false);
    const [message, setMessage] = useState(null);

    useEffect(() => {
        const fetchStatus = async () => {
            try {
                // [Hydrogen 4] Original axios.get('/api/agentsim/status') commented out:
                // const token = localStorage.getItem('token');
                // const res = await axios.get('/api/agentsim/status', {
                //     headers: token ? { Authorization: `Bearer ${token}` } : {}
                // });
                const res = await apiClient.get('/api/agentsim/status');
                if (res.data) {
                    setIsEnabled(res.data.isEnabled || false);
                    // [Hydrogen 4] Original: setBaseUrl(res.data.baseUrl || 'http://localhost:5000');
                    setBaseUrl(res.data.baseUrl || 'https://voiceagent.nksny.com');
                    setAgentLimit(res.data.agentLimit || 5);
                    if (res.data.maskedApiKey) {
                        setApiKey(res.data.maskedApiKey);
                    }
                }
            } catch (err) {
                console.error('Failed to load Agent Simulator settings:', err);
            }
        };
        fetchStatus();
    }, []);

    const handleTest = async () => {
        setTesting(true);
        setMessage(null);
        try {
            // [Hydrogen 4] Original axios.post('/api/agentsim/test') commented out:
            // const token = localStorage.getItem('token');
            // const res = await axios.post('/api/agentsim/test', { baseUrl, apiKey }, {
            //     headers: token ? { Authorization: `Bearer ${token}` } : {}
            // });
            const res = await apiClient.post('/api/agentsim/test', { baseUrl, apiKey });
            setMessage({ type: 'success', text: res.data.message });
        } catch (err) {
            setMessage({ type: 'error', text: err.response?.data?.message || err.message || 'Connection test failed' });
        } finally {
            setTesting(false);
        }
    };

    const handleSave = async (e) => {
        e.preventDefault();
        setLoading(true);
        setMessage(null);
        try {
            // [Hydrogen 4] Original axios.post('/api/agentsim/settings') commented out:
            // const token = localStorage.getItem('token');
            // const res = await axios.post('/api/agentsim/settings', {
            //     baseUrl,
            //     apiKey,
            //     isEnabled,
            //     agentLimit: Number(agentLimit)
            // }, {
            //     headers: token ? { Authorization: `Bearer ${token}` } : {}
            // });
            const res = await apiClient.post('/api/agentsim/settings', {
                baseUrl,
                apiKey,
                isEnabled,
                agentLimit: Number(agentLimit)
            });
            setMessage({ type: 'success', text: res.data.message || 'Settings saved successfully!' });
        } catch (err) {
            setMessage({ type: 'error', text: err.response?.data?.error || err.message || 'Save failed' });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div style={{ maxWidth: '650px', padding: '24px', backgroundColor: '#ffffff', borderRadius: '10px', boxShadow: '0 1px 3px rgba(0,0,0,0.1)' }}>
            <h2 style={{ fontSize: '20px', fontWeight: 'bold', color: '#0f172a', marginBottom: '8px' }}>
                🤖 Agent Simulator Integration
            </h2>
            <p style={{ fontSize: '14px', color: '#64748b', marginBottom: '20px' }}>
                Connect this dialer account to your autonomous AI voice agents. Campaigns and Inbound lines can route directly to assigned AI agents.
            </p>

            {message && (
                <div style={{
                    padding: '12px 16px',
                    borderRadius: '6px',
                    marginBottom: '16px',
                    fontSize: '14px',
                    backgroundColor: message.type === 'success' ? '#dcfce7' : '#fee2e2',
                    color: message.type === 'success' ? '#166534' : '#991b1b',
                    border: `1px solid ${message.type === 'success' ? '#bbf7d0' : '#fecaca'}`
                }}>
                    {message.text}
                </div>
            )}

            <form onSubmit={handleSave}>
                <div style={{ marginBottom: '16px' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', fontWeight: '600', color: '#1e293b', cursor: 'pointer' }}>
                        <input
                            type="checkbox"
                            checked={isEnabled}
                            onChange={(e) => setIsEnabled(e.target.checked)}
                            style={{ width: '16px', height: '16px' }}
                        />
                        Enable Agent Simulator for this Account
                    </label>
                </div>

                <div style={{ marginBottom: '16px' }}>
                    <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#334155', marginBottom: '6px' }}>
                        Agent Simulator Base URL
                    </label>
                    <input
                        type="text"
                        value={baseUrl}
                        onChange={(e) => setBaseUrl(e.target.value)}
                        placeholder="e.g. https://voiceagent.nksny.com"
                        style={{ width: '100%', padding: '9px 12px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '14px' }}
                        required
                    />
                    <small style={{ color: '#64748b', fontSize: '12px', display: 'block', marginTop: '4px' }}>
                        The HTTPS URL where your VoiceAgent AI server is running (e.g. https://voiceagent.nksny.com).
                    </small>
                </div>

                <div style={{ marginBottom: '20px' }}>
                    <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#334155', marginBottom: '6px' }}>
                        Client X-Api-Key
                    </label>
                    <input
                        type="password"
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        placeholder="Enter the tenant API key from Agent Simulator"
                        style={{ width: '100%', padding: '9px 12px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '14px' }}
                        required
                    />
                    <small style={{ color: '#64748b', fontSize: '12px', display: 'block', marginTop: '4px' }}>
                        {/* [Hydrogen 4] Updated hint */}Generated in Agent Simulator under Integrations → API Keys (or SuperAdmin panel).
                    </small>
                </div>

                <div style={{ display: 'flex', gap: '12px', marginTop: '24px' }}>
                    <button
                        type="button"
                        onClick={handleTest}
                        disabled={testing}
                        style={{
                            padding: '10px 18px',
                            backgroundColor: '#f1f5f9',
                            color: '#334155',
                            border: '1px solid #cbd5e1',
                            borderRadius: '6px',
                            fontSize: '14px',
                            fontWeight: '600',
                            cursor: 'pointer'
                        }}
                    >
                        {testing ? 'Testing...' : 'Test Connection'}
                    </button>

                    <button
                        type="submit"
                        disabled={loading}
                        style={{
                            padding: '10px 22px',
                            backgroundColor: '#0284c7',
                            color: '#ffffff',
                            border: 'none',
                            borderRadius: '6px',
                            fontSize: '14px',
                            fontWeight: '600',
                            cursor: 'pointer'
                        }}
                    >
                        {loading ? 'Saving...' : 'Save Settings'}
                    </button>
                </div>
            </form>
        </div>
    );
};

export default AgentSimulatorSettings;
