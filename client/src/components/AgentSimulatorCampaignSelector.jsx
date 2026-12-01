import React, { useState, useEffect } from 'react';
// [Hydrogen 4] Replaced raw axios (which hit Vite :5173 without proxy) with apiClient pointing to VITE_BACKEND_URL (:5050)
// import axios from 'axios';
import apiClient from '@/utils/apiClient';

/**
 * AgentSimulatorCampaignSelector
 * 
 * Drop this component directly into your Campaign Creation / Edit form in the dialer.
 * 
 * Props:
 *  - agentSimEnabled: boolean
 *  - agentSimAgentId: string
 *  - onChange: ({ agentSimEnabled, agentSimAgentId }) => void
 */
const AgentSimulatorCampaignSelector = ({ agentSimEnabled = false, agentSimAgentId = '', onChange }) => {
    const [agents, setAgents] = useState([]);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState(null);

    useEffect(() => {
        if (!agentSimEnabled) return;

        const fetchAgents = async () => {
            setIsLoading(true);
            setError(null);
            try {
                // [Hydrogen 4] Original axios.get('/api/agentsim/agents') commented out:
                // const token = localStorage.getItem('token');
                // const response = await axios.get('/api/agentsim/agents', {
                //     headers: token ? { Authorization: `Bearer ${token}` } : {}
                // });
                const response = await apiClient.get('/api/agentsim/agents');
                const list = Array.isArray(response.data) ? response.data : (response.data?.agents || []);
                setAgents(list);
            } catch (err) {
                console.error('Failed to load Agent Simulator agents:', err);
                setError(err.response?.data?.error || 'Could not connect to Agent Simulator. Make sure it is configured in Settings.');
            } finally {
                setIsLoading(false);
            }
        };

        fetchAgents();
    }, [agentSimEnabled]);

    return (
        <div style={{
            marginTop: '16px',
            marginBottom: '16px',
            padding: '16px',
            borderRadius: '8px',
            border: '1px solid #e2e8f0',
            backgroundColor: agentSimEnabled ? '#f0f9ff' : '#f8fafc'
        }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                    <label style={{ fontWeight: '600', fontSize: '14px', color: '#1e293b', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <input
                            type="checkbox"
                            checked={agentSimEnabled}
                            onChange={(e) => {
                                const checked = e.target.checked;
                                onChange({
                                    agentSimEnabled: checked,
                                    agentSimAgentId: checked ? agentSimAgentId : ''
                                });
                            }}
                            style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                        />
                        🤖 Use AI Agent (Agent Simulator)
                    </label>
                    <p style={{ margin: '4px 0 0 24px', fontSize: '12px', color: '#64748b' }}>
                        When enabled, answered calls in this campaign are automatically handled by an autonomous AI voice agent.
                    </p>
                </div>
            </div>

            {agentSimEnabled && (
                <div style={{ marginTop: '14px', marginLeft: '24px' }}>
                    <label style={{ display: 'block', fontSize: '13px', fontWeight: '500', color: '#334155', marginBottom: '6px' }}>
                        Select Assigned AI Agent:
                    </label>

                    {isLoading ? (
                        <div style={{ fontSize: '13px', color: '#0284c7' }}>Loading AI agents from Agent Simulator...</div>
                    ) : error ? (
                        <div style={{ fontSize: '12px', color: '#dc2626', background: '#fee2e2', padding: '8px', borderRadius: '4px' }}>
                            {error}
                        </div>
                    ) : agents.length === 0 ? (
                        <div style={{ fontSize: '12px', color: '#d97706', background: '#fef3c7', padding: '8px', borderRadius: '4px' }}>
                            No AI agents found. Please create an agent in Agent Simulator first.
                        </div>
                    ) : (
                        <select
                            value={agentSimAgentId}
                            onChange={(e) => onChange({ agentSimEnabled: true, agentSimAgentId: e.target.value })}
                            style={{
                                width: '100%',
                                maxWidth: '400px',
                                padding: '8px 12px',
                                borderRadius: '6px',
                                border: '1px solid #cbd5e1',
                                fontSize: '14px',
                                backgroundColor: '#ffffff'
                            }}
                        >
                            <option value="">-- Choose an AI Agent --</option>
                            {agents.map((agent) => (
                                <option key={agent.id || agent._id} value={agent.id || agent._id}>
                                    {agent.name} {agent.role ? `(${agent.role})` : ''} - {agent.configuration?.voiceLanguage || 'en-US'}
                                </option>
                            ))}
                        </select>
                    )}
                </div>
            )}
        </div>
    );
};

export default AgentSimulatorCampaignSelector;
