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
        d.plans.forEach(p => {
          init[p.tier] = {
            label: p.label,
            price: p.price,
            tagline: p.tagline,
            maxAgents: p.maxAgents,
            maxCampaigns: p.maxCampaigns,
            features: Array.isArray(p.features) ? p.features.map(f => ({ ...f })) : [],
          };
        });
        setEdits(init);
      }
    } catch { showAlert('error', 'Failed to load plans.'); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const set = (tier, field, val) => setEdits(prev => {
    const cur = prev[tier] || {};
    let nextFeatures = cur.features || [];
    if (field === 'maxAgents' && val !== '') {
      const n = Number(val);
      const labelText = n >= 999 ? 'Unlimited agents' : `${n} Agent seat${n === 1 ? '' : 's'}`;
      nextFeatures = nextFeatures.map(f =>
        /\bagent\s*seats?\b|\bunlimited\s*agents?\b/i.test(f.text || '') ? { ...f, text: labelText, included: true } : f
      );
    }
    if (field === 'maxCampaigns' && val !== '') {
      const c = Number(val);
      const campText = c >= 999 ? 'Unlimited campaigns' : `${c} Active campaign${c === 1 ? '' : 's'}`;
      nextFeatures = nextFeatures.map(f =>
        /\bactive\s*campaigns?\b|\bunlimited\s*campaigns?\b/i.test(f.text || '') ? { ...f, text: campText, included: true } : f
      );
    }
    return { ...prev, [tier]: { ...cur, [field]: val, features: nextFeatures } };
  });

  const setFeature = (tier, idx, key, val) => setEdits(prev => {
    const cur = prev[tier] || {};
    const list = [...(cur.features || [])];
    list[idx] = { ...list[idx], [key]: val };
    return { ...prev, [tier]: { ...cur, features: list } };
  });

  const addFeature = (tier) => setEdits(prev => {
    const cur = prev[tier] || {};
    return { ...prev, [tier]: { ...cur, features: [...(cur.features || []), { text: '', included: true, soon: false }] } };
  });

  const removeFeature = (tier, idx) => setEdits(prev => {
    const cur = prev[tier] || {};
    return { ...prev, [tier]: { ...cur, features: (cur.features || []).filter((_, i) => i !== idx) } };
  });

  const save = async (tier) => {
    setSaving(s => ({ ...s, [tier]: true }));
    try {
      const payload = {
        ...edits[tier],
        features: (edits[tier]?.features || []).filter(f => f.text && f.text.trim()),
      };
      const r = await fetch(`${API}/api/super-admin/plans/${tier}`, {
        method: 'PUT', headers: ah(), body: JSON.stringify(payload),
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
            const featList = e.features || plan.features || [];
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
                  <input type="number" min="0" value={e.price ?? ''} onChange={v => set(plan.tier, 'price', v.target.value)} />
                </div>

                <div className="sa-plan-field">
                  <label>Tagline</label>
                  <input value={e.tagline || ''} onChange={v => set(plan.tier, 'tagline', v.target.value)} />
                </div>

                <div className="sa-plan-field-row">
                  <div className="sa-plan-field">
                    <label>Max Agents</label>
                    <input type="number" min="1" value={e.maxAgents ?? ''} onChange={v => set(plan.tier, 'maxAgents', v.target.value)} />
                  </div>
                  <div className="sa-plan-field">
                    <label>Max Campaigns</label>
                    <input type="number" min="1" value={e.maxCampaigns ?? ''} onChange={v => set(plan.tier, 'maxCampaigns', v.target.value)} />
                  </div>
                </div>

                <div className="sa-plan-field">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label style={{ margin: 0 }}>Features (editable)</label>
                    <button type="button" className="sa-btn sa-btn-ghost" style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => addFeature(plan.tier)}>+ Add</button>
                  </div>
                  <div className="sa-plan-features-list" style={{ gap: 6 }}>
                    {featList.map((f, i) => (
                      <div key={i} className="sa-plan-feature-row" style={{ gap: 6 }}>
                        <input
                          type="checkbox"
                          title="Included in plan"
                          checked={f.included !== false}
                          onChange={ev => setFeature(plan.tier, i, 'included', ev.target.checked)}
                        />
                        <input
                          type="text"
                          value={f.text || ''}
                          placeholder="Feature description"
                          onChange={ev => setFeature(plan.tier, i, 'text', ev.target.value)}
                          style={{ flex: 1, padding: '5px 8px', fontSize: 12 }}
                        />
                        <label style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 10, color: '#FFD700', cursor: 'pointer', textTransform: 'none', margin: 0 }}>
                          <input
                            type="checkbox"
                            checked={!!f.soon}
                            onChange={ev => setFeature(plan.tier, i, 'soon', ev.target.checked)}
                          /> Soon
                        </label>
                        <button
                          type="button"
                          onClick={() => removeFeature(plan.tier, i)}
                          style={{ background: 'none', border: 'none', color: '#ff4757', cursor: 'pointer', fontSize: 12, padding: '0 4px' }}
                          title="Remove feature"
                        >✕</button>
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
