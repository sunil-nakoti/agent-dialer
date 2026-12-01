import React, { useState, useEffect, useCallback } from 'react';
// [Hydrogen 4] Original: const API = import.meta.env.VITE_BACKEND_URL || 'https://byocdialer.nksny.com';
const API = import.meta.env.VITE_BACKEND_URL || '';
const ah = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` });

export default function SAPlans({ showAlert }) {
  const [plans, setPlans] = useState([]);
  const [saving, setSaving] = useState({});
  const [edits, setEdits] = useState({});

  const load = useCallback(async () => {
    try {
      const r = await fetch(`${API}/api/super-admin/plans`, { headers: ah() });
      const d = await r.json();
      if (d.plans) {
        setPlans(d.plans);
        const init = {};
        d.plans.forEach(p => { init[p.tier] = { label: p.label, price: p.price, tagline: p.tagline, maxAgents: p.maxAgents, maxCampaigns: p.maxCampaigns }; });
        setEdits(init);
      }
    } catch { showAlert('error', 'Failed to load plans.'); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const set = (tier, field, val) => setEdits(prev => ({ ...prev, [tier]: { ...prev[tier], [field]: val } }));

  const save = async (tier) => {
    setSaving(s => ({ ...s, [tier]: true }));
    try {
      const r = await fetch(`${API}/api/super-admin/plans/${tier}`, {
        method: 'PUT', headers: ah(), body: JSON.stringify(edits[tier]),
      });
      const d = await r.json();
      if (r.ok) { showAlert('success', `✅ ${tier} plan updated!`); load(); }
      else showAlert('error', d.message);
    } catch { showAlert('error', 'Network error.'); }
    finally { setSaving(s => ({ ...s, [tier]: false })); }
  };

  const tierColor = { starter: '#0984E3', professional: '#00B894', enterprise: '#6C63FF' };

  return (
    <div>
      <div className="sa-section">
        <div className="sa-section-header">
          <span className="sa-section-title">📋 Plan Settings</span>
          <span style={{ fontSize: 12, color: 'var(--sa-muted)' }}>Changes reflect on landing page immediately</span>
        </div>
        <div className="sa-plans-grid">
          {plans.map(plan => {
            const e = edits[plan.tier] || {};
            return (
              <div key={plan.tier} className={`sa-plan-card ${plan.tier}`}>
                <div className="sa-plan-card-header">
                  <span className="sa-plan-card-title" style={{ color: tierColor[plan.tier] }}>
                    {plan.tier.charAt(0).toUpperCase() + plan.tier.slice(1)}
                  </span>
                  {plan.featured && <span style={{ fontSize: 10, background: 'rgba(0,184,148,0.15)', color: '#00B894', padding: '2px 8px', borderRadius: 10, fontWeight: 700 }}>FEATURED</span>}
                </div>

                <div className="sa-plan-field">
                  <label>Display Label</label>
                  <input value={e.label || ''} onChange={v => set(plan.tier, 'label', v.target.value)} />
                </div>

                <div className="sa-plan-field">
                  <label>Monthly Price (USD)</label>
                  <input type="number" min="0" value={e.price || ''} onChange={v => set(plan.tier, 'price', v.target.value)} />
                </div>

                <div className="sa-plan-field">
                  <label>Tagline</label>
                  <input value={e.tagline || ''} onChange={v => set(plan.tier, 'tagline', v.target.value)} />
                </div>

                <div className="sa-plan-field-row">
                  <div className="sa-plan-field">
                    <label>Max Agents</label>
                    <input type="number" min="1" value={e.maxAgents || ''} onChange={v => set(plan.tier, 'maxAgents', v.target.value)} />
                  </div>
                  <div className="sa-plan-field">
                    <label>Max Campaigns</label>
                    <input type="number" min="1" value={e.maxCampaigns || ''} onChange={v => set(plan.tier, 'maxCampaigns', v.target.value)} />
                  </div>
                </div>

                <div className="sa-plan-field">
                  <label>Features (current)</label>
                  <div className="sa-plan-features-list">
                    {(plan.features || []).map((f, i) => (
                      <div key={i} className="sa-plan-feature-row">
                        <span style={{ color: f.included ? 'var(--sa-text)' : 'var(--sa-muted)' }}>
                          {f.included ? '✓' : '○'} {f.text}
                          {f.soon && <span style={{ marginLeft: 6, fontSize: 10, color: '#FFD700' }}>Soon</span>}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <button className="sa-btn sa-btn-primary sa-plan-save-btn" onClick={() => save(plan.tier)} disabled={saving[plan.tier]}>
                  {saving[plan.tier] ? 'Saving…' : '💾 Save Plan'}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
