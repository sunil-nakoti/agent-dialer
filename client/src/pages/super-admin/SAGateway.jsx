import React, { useState, useEffect, useCallback } from 'react';

// [Hydrogen 4] Original: const API = import.meta.env.VITE_BACKEND_URL || 'https://byocdialer.nksny.com';
const API = import.meta.env.VITE_BACKEND_URL || '';
const ah = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` });

const EMPTY_STRIPE = { secretKey: '', publishableKey: '', webhookSecret: '', sandboxMode: false, planIds: { starter: '', professional: '', enterprise: '' } };
const EMPTY_PAYPAL = { clientId: '', clientSecret: '', sandboxMode: true, baseUrl: 'https://api-m.sandbox.paypal.com', planIds: { starter: '', professional: '', enterprise: '' } };

function StatusDot({ ok }) {
  if (ok === null || ok === undefined) return <span style={{ fontSize: 12, color: 'var(--sa-muted)' }}>Not tested</span>;
  return ok
    ? <span style={{ color: 'var(--sa-success)', fontWeight: 600, fontSize: 13 }}>✅ Connected</span>
    : <span style={{ color: 'var(--sa-error)', fontWeight: 600, fontSize: 13 }}>❌ Failed</span>;
}

function GatewayCard({ provider, icon, title, config, onSave, onTest }) {
  const isStripe = provider === 'stripe';
  const [form, setForm] = useState(isStripe ? EMPTY_STRIPE : EMPTY_PAYPAL);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestRes] = useState(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!config) return;
    if (isStripe) {
      setForm({
        secretKey: config.secretKey || '',
        publishableKey: config.publishableKey || '',
        webhookSecret: config.webhookSecret || '',
        sandboxMode: !!config.sandboxMode,
        planIds: config.planIds || { starter: '', professional: '', enterprise: '' },
      });
    } else {
      setForm({
        clientId: config.clientId || '',
        clientSecret: config.clientSecret || '',
        sandboxMode: config.sandboxMode !== false,
        baseUrl: config.baseUrl || 'https://api-m.sandbox.paypal.com',
        planIds: config.planIds || { starter: '', professional: '', enterprise: '' },
      });
    }
  }, [config]);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const setPlanId = (tier, v) => setForm(f => ({ ...f, planIds: { ...f.planIds, [tier]: v } }));

  const handleSave = async () => {
    setSaving(true);
    const result = await onSave(provider, form);
    setSaving(false);
    if (result?.ok) setTestRes(null);
  };

  const handleTest = async () => {
    setTesting(true);
    setTestRes(null);
    const result = await onTest(provider);
    setTesting(false);
    setTestRes(result);
  };

  const sandboxToggle = (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, color: 'var(--sa-muted)' }}>
      <input type="checkbox" style={{ accentColor: 'var(--sa-accent)', width: 15, height: 15 }}
        checked={!!form.sandboxMode} onChange={e => set('sandboxMode', e.target.checked)} />
      Sandbox / Test Mode
    </label>
  );

  return (
    <div className="sa-section" style={{ marginBottom: 24 }}>
      <div className="sa-section-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <span style={{ fontSize: 28 }}>{icon}</span>
          <div>
            <div className="sa-section-title">{title}</div>
            <div style={{ fontSize: 12, color: 'var(--sa-muted)', marginTop: 2 }}>
              {config?.configured ? 'Credentials saved in database (encrypted)' : '⚠ Not configured — using .env fallback'}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <StatusDot ok={testResult?.ok ?? config?.lastTestOk} />
          <button className="sa-btn sa-btn-ghost" onClick={handleTest} disabled={testing} style={{ fontSize: 12 }}>
            {testing ? '⏳ Testing…' : '🔌 Test Connection'}
          </button>
          <button className="sa-btn sa-btn-ghost" onClick={() => setShow(s => !s)} style={{ fontSize: 12 }}>
            {show ? '▲ Hide' : '⚙ Configure'}
          </button>
        </div>
      </div>

      {testResult && (
        <div style={{
          padding: '10px 24px', fontSize: 13,
          color: testResult.ok ? 'var(--sa-success)' : 'var(--sa-error)',
          background: testResult.ok ? 'rgba(46,213,115,0.05)' : 'rgba(255,71,87,0.05)',
          borderTop: '1px solid var(--sa-border)'
        }}>
          {testResult.ok ? '✅' : '❌'} {testResult.message}
        </div>
      )}

      {show && (
        <div style={{ padding: 24, borderTop: '1px solid var(--sa-border)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            {isStripe ? (
              <>
                <div className="sa-form-group">
                  <label>Secret Key (sk_live_... or sk_test_...)</label>
                  <input type="password" placeholder={form.secretKey || 'sk_live_…'} value={form.secretKey}
                    onChange={e => set('secretKey', e.target.value)} />
                </div>
                <div className="sa-form-group">
                  <label>Publishable Key (pk_live_...)</label>
                  <input type="text" placeholder="pk_live_…" value={form.publishableKey}
                    onChange={e => set('publishableKey', e.target.value)} />
                </div>
                <div className="sa-form-group" style={{ gridColumn: '1/-1' }}>
                  <label>Webhook Secret (whsec_...)</label>
                  <input type="password" placeholder="whsec_…" value={form.webhookSecret}
                    onChange={e => set('webhookSecret', e.target.value)} />
                </div>
              </>
            ) : (
              <>
                <div className="sa-form-group">
                  <label>Client ID</label>
                  <input type="password" placeholder="Client ID" value={form.clientId}
                    onChange={e => set('clientId', e.target.value)} />
                </div>
                <div className="sa-form-group">
                  <label>Client Secret</label>
                  <input type="password" placeholder="Client Secret" value={form.clientSecret}
                    onChange={e => set('clientSecret', e.target.value)} />
                </div>
                <div className="sa-form-group" style={{ gridColumn: '1/-1' }}>
                  <label>API Base URL</label>
                  <input type="text" value={form.baseUrl} onChange={e => set('baseUrl', e.target.value)} />
                </div>
              </>
            )}

            <div className="sa-form-group" style={{ gridColumn: '1/-1' }}>
              {sandboxToggle}
            </div>

            <div style={{ gridColumn: '1/-1' }}>
              <div style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--sa-muted)', marginBottom: 12 }}>
                {isStripe ? 'Stripe Price IDs' : 'PayPal Plan IDs'}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
                {['starter', 'professional', 'enterprise'].map(tier => (
                  <div key={tier} className="sa-form-group">
                    <label>{tier.charAt(0).toUpperCase() + tier.slice(1)}</label>
                    <input type="text"
                      placeholder={isStripe ? `price_xxx_${tier.slice(0, 3)}` : `P-xxx_${tier.slice(0, 3)}`}
                      value={form.planIds?.[tier] || ''}
                      onChange={e => setPlanId(tier, e.target.value)} />
                  </div>
                ))}
              </div>
            </div>

            <div style={{ gridColumn: '1/-1', display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
              <button className="sa-btn sa-btn-primary" onClick={handleSave} disabled={saving}>
                {saving ? '⏳ Saving…' : `💾 Save ${title} Config`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function SAGateway({ showAlert }) {
  const [configs, setConfigs] = useState({ stripe: null, paypal: null });
  const [txData, setTxData] = useState({ transactions: [], monthlyRevenue: 0, thisMonthCount: 0 });
  const [txSource, setTxSource] = useState('all');
  const [txLoading, setTxLoad] = useState(true);
  const [expanded, setExpanded] = useState(null);

  const loadConfigs = useCallback(async () => {
    try {
      const r = await fetch(`${API}/api/super-admin/gateway`, { headers: ah() });
      const d = await r.json();
      setConfigs(d);
    } catch { /* network */ }
  }, []);

  const loadTx = useCallback(async (src = txSource) => {
    setTxLoad(true);
    try {
      const r = await fetch(`${API}/api/super-admin/gateway/transactions?source=${src}&limit=50`, { headers: ah() });
      const d = await r.json();
      setTxData(d);
    } catch { /* network */ }
    finally { setTxLoad(false); }
  }, [txSource]);

  useEffect(() => { loadConfigs(); loadTx(); }, [loadConfigs, loadTx]);

  const handleSave = async (provider, form) => {
    try {
      const r = await fetch(`${API}/api/super-admin/gateway/${provider}`, {
        method: 'PUT', headers: ah(), body: JSON.stringify(form),
      });
      const d = await r.json();
      if (r.ok) { showAlert('success', d.message); loadConfigs(); return { ok: true }; }
      else { showAlert('error', d.message); return { ok: false }; }
    } catch { showAlert('error', 'Network error.'); return { ok: false }; }
  };

  const handleTest = async (provider) => {
    try {
      const r = await fetch(`${API}/api/super-admin/gateway/${provider}/test`, { method: 'POST', headers: ah() });
      return await r.json();
    } catch { return { ok: false, message: 'Network error.' }; }
  };

  const handleRefund = async (chargeId) => {
    if (!confirm(`Refund charge ${chargeId}?`)) return;
    try {
      const r = await fetch(`${API}/api/super-admin/gateway/stripe/refund`, {
        method: 'POST', headers: ah(), body: JSON.stringify({ chargeId }),
      });
      const d = await r.json();
      if (r.ok) { showAlert('success', `✅ Refunded: ${d.refundId}`); loadTx(); }
      else showAlert('error', d.message);
    } catch { showAlert('error', 'Network error.'); }
  };

  const statusColor = s => s === 'succeeded' ? 'var(--sa-success)' : s === 'failed' ? 'var(--sa-error)' : 'var(--sa-warning)';
  const fmt = cents => cents ? `$${(cents / 100).toFixed(2)}` : '—';
  const fmtDate = d => d ? new Date(d).toLocaleString() : '—';

  const SOURCES = ['all', 'stripe', 'paypal', 'manual'];

  return (
    <div>
      {/* ── Gateway Config Cards ── */}
      <GatewayCard provider="stripe" icon="💳" title="Stripe" config={configs.stripe} onSave={handleSave} onTest={handleTest} />
      <GatewayCard provider="paypal" icon="🅿" title="PayPal" config={configs.paypal} onSave={handleSave} onTest={handleTest} />

      {/* ── Live Transactions ── */}
      <div className="sa-section">
        <div className="sa-section-header">
          <span className="sa-section-title">📊 Live Transactions</span>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {SOURCES.map(s => (
              <button key={s} className={`sa-enq-filter${txSource === s ? ' active' : ''}`}
                onClick={() => { setTxSource(s); loadTx(s); }}>
                {s.charAt(0).toUpperCase() + s.slice(1)}
              </button>
            ))}
            <button className="sa-btn sa-btn-ghost" style={{ fontSize: 12 }} onClick={() => loadTx(txSource)}>↻</button>
          </div>
        </div>

        {/* Monthly Summary */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 16, padding: '20px 24px', borderBottom: '1px solid var(--sa-border)' }}>
          <div style={{ background: 'rgba(46,213,115,0.06)', border: '1px solid rgba(46,213,115,0.15)', borderRadius: 12, padding: '16px 20px' }}>
            <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--sa-muted)', marginBottom: 8 }}>This Month Revenue</div>
            <div style={{ fontSize: 28, fontWeight: 800, color: 'var(--sa-success)' }}>{fmt(txData.monthlyRevenue)}</div>
          </div>
          <div style={{ background: 'rgba(108,99,255,0.06)', border: '1px solid rgba(108,99,255,0.15)', borderRadius: 12, padding: '16px 20px' }}>
            <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--sa-muted)', marginBottom: 8 }}>Payments This Month</div>
            <div style={{ fontSize: 28, fontWeight: 800, color: 'var(--sa-accent)' }}>{txData.thisMonthCount}</div>
          </div>
          <div style={{ background: 'rgba(0,212,170,0.06)', border: '1px solid rgba(0,212,170,0.15)', borderRadius: 12, padding: '16px 20px' }}>
            <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--sa-muted)', marginBottom: 8 }}>Total Transactions</div>
            <div style={{ fontSize: 28, fontWeight: 800, color: 'var(--sa-accent2)' }}>{txData.total || 0}</div>
          </div>
        </div>

        {txLoading ? <div className="sa-loading-dots"><span /><span /><span /></div>
          : !txData.transactions?.length ? (
            <div className="sa-empty">
              {txSource === 'all' && !configs.stripe?.configured && !configs.paypal?.configured
                ? '⚠ Configure your Stripe or PayPal credentials above to see live transactions.'
                : 'No transactions found for the selected filter.'}
            </div>
          ) : (
            <div className="sa-table-wrap">
              <table className="sa-table">
                <thead>
                  <tr><th>ID</th><th>Gateway</th><th>Customer</th><th>Amount</th><th>Status</th><th>Date</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  {txData.transactions.map((tx, i) => (
                    <React.Fragment key={tx.id || i}>
                      <tr>
                        <td><code style={{ fontSize: 11, color: 'var(--sa-accent)', background: 'rgba(108,99,255,0.08)', padding: '2px 6px', borderRadius: 4 }}>{(tx.id || '').slice(0, 18)}</code></td>
                        <td>
                          <span style={{ fontSize: 12, fontWeight: 600, color: tx.source === 'stripe' ? '#635BFF' : tx.source === 'paypal' ? '#009CDE' : 'var(--sa-muted)' }}>
                            {tx.source === 'stripe' ? '💳' : tx.source === 'paypal' ? '🅿' : '🔧'} {tx.source}
                          </span>
                        </td>
                        <td>
                          <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--sa-text)' }}>{tx.description?.slice(0, 30)}</div>
                          <div style={{ fontSize: 11, color: 'var(--sa-muted)' }}>{tx.email}</div>
                        </td>
                        <td style={{ fontWeight: 700, color: 'var(--sa-accent2)', fontSize: 14 }}>{fmt(tx.amount)}</td>
                        <td>
                          <span style={{ fontSize: 12, fontWeight: 600, color: statusColor(tx.status) }}>
                            {tx.status === 'succeeded' ? '✅' : tx.status === 'failed' ? '❌' : '⏳'} {tx.status}
                          </span>
                          {tx.refunded && <span style={{ marginLeft: 6, fontSize: 10, color: 'var(--sa-muted)' }}>(refunded)</span>}
                        </td>
                        <td style={{ fontSize: 12, color: 'var(--sa-muted)' }}>{fmtDate(tx.paidAt)}</td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            {tx.receiptUrl && <a href={tx.receiptUrl} target="_blank" rel="noopener noreferrer" className="sa-btn sa-btn-ghost" style={{ padding: '4px 8px', fontSize: 11 }}>🧾 Receipt</a>}
                            {tx.source === 'stripe' && tx.status === 'succeeded' && !tx.refunded && (
                              <button className="sa-btn sa-btn-danger" style={{ padding: '4px 8px', fontSize: 11 }} onClick={() => handleRefund(tx.id)}>↩ Refund</button>
                            )}
                            <button className="sa-btn sa-btn-ghost" style={{ padding: '4px 8px', fontSize: 11 }} onClick={() => setExpanded(expanded === tx.id ? null : tx.id)}>
                              {expanded === tx.id ? '▲' : '▼'}
                            </button>
                          </div>
                        </td>
                      </tr>
                      {expanded === tx.id && (
                        <tr className="sa-invoice-row">
                          <td colSpan={7}>
                            <div style={{ padding: '8px 0', fontSize: 12, color: 'var(--sa-muted)', display: 'flex', flexWrap: 'wrap', gap: 24 }}>
                              <span><strong>Full ID:</strong> {tx.id}</span>
                              <span><strong>Currency:</strong> {(tx.currency || 'usd').toUpperCase()}</span>
                              <span><strong>Email:</strong> {tx.email || '—'}</span>
                              <span><strong>Description:</strong> {tx.description || '—'}</span>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </div>
    </div>
  );
}
