import React, { useState, useEffect, useCallback } from 'react';

// [Hydrogen 4] Original: const API = import.meta.env.VITE_BACKEND_URL || 'https://byocdialer.nksny.com';
const API = import.meta.env.VITE_BACKEND_URL || '';
const ah = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` });
const PLAN_MRR = { starter: 29, professional: 79, enterprise: 199 };

function fmt(cents) { return (cents || cents === 0) ? `$${(cents / 100).toFixed(2)}` : '—'; }
function fmtDate(d) { return d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'; }
function fmtMoney(n) { return `$${(n || 0).toLocaleString()}`; }

function SubStatus({ status }) {
  return <span className={`status-badge ${status || 'inactive'}`}>{status || 'inactive'}</span>;
}

function ThisMonthBadge({ invoices }) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const paid = (invoices || []).find(inv => new Date(inv.paidAt) >= start);
  if (paid) {
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: 'rgba(46,213,115,0.12)', color: 'var(--sa-success)', border: '1px solid rgba(46,213,115,0.25)', borderRadius: 20, padding: '2px 10px', fontSize: 11, fontWeight: 700 }}>
        ✅ Paid {fmt(paid.amount)}
      </span>
    );
  }
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: 'rgba(255,71,87,0.1)', color: 'var(--sa-error)', border: '1px solid rgba(255,71,87,0.25)', borderRadius: 20, padding: '2px 10px', fontSize: 11, fontWeight: 700 }}>
      ❌ Not paid
    </span>
  );
}

function TenantBillingModal({ tenantId, tenantName, onClose, showAlert }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`${API}/api/super-admin/gateway/tenant/${tenantId}/billing`, { headers: ah() })
      .then(r => r.json())
      .then(d => { setData(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, [tenantId]);

  const hold = async (hold) => {
    const r = await fetch(`${API}/api/super-admin/tenants/${tenantId}/hold`, {
      method: 'PATCH', headers: ah(), body: JSON.stringify({ hold }),
    });
    const d = await r.json();
    if (r.ok) { showAlert('success', d.message); onClose(true); }
    else showAlert('error', d.message);
  };

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 600, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ background: 'var(--sa-card)', border: '1px solid var(--sa-border)', borderRadius: 20, padding: 32, width: '100%', maxWidth: 600, maxHeight: '85vh', overflowY: 'auto', boxShadow: '0 24px 80px rgba(0,0,0,0.6)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
          <h3 style={{ color: '#fff', fontSize: 18, margin: 0 }}>💳 Billing — {tenantName}</h3>
          <button className="sa-btn sa-btn-ghost" style={{ padding: '4px 10px' }} onClick={() => onClose(false)}>✕</button>
        </div>

        {loading ? <div className="sa-loading-dots"><span /><span /><span /></div> : !data ? (
          <p style={{ color: 'var(--sa-muted)' }}>Failed to load billing data.</p>
        ) : (
          <>
            {/* Account Status */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 24 }}>
              {[
                { label: 'Plan Tier', val: data.user?.planTier || '—' },
                { label: 'Payment Gateway', val: data.subscription?.gateway || '—' },
                { label: 'Sub Status', val: <SubStatus status={data.subscription?.status} /> },
                { label: 'Account Status', val: data.user?.isSuspended ? <span style={{ color: 'var(--sa-error)', fontWeight: 700 }}>⏸ Suspended</span> : <span style={{ color: 'var(--sa-success)', fontWeight: 700 }}>✅ Active</span> },
                { label: 'Current Period End', val: fmtDate(data.subscription?.currentPeriodEnd) },
                { label: 'This Month', val: <ThisMonthBadge invoices={data.subscription?.invoices} /> },
              ].map(({ label, val }) => (
                <div key={label} style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--sa-border)', borderRadius: 10, padding: '12px 14px' }}>
                  <div style={{ fontSize: 11, color: 'var(--sa-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 }}>{label}</div>
                  <div style={{ fontSize: 14, color: 'var(--sa-text)', fontWeight: 500 }}>{val}</div>
                </div>
              ))}
            </div>

            {/* Live Gateway Data */}
            {data.liveData && !data.liveData.error && (
              <div style={{ marginBottom: 24 }}>
                <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--sa-muted)', marginBottom: 12 }}>Live Gateway Data</div>
                <div style={{ background: 'rgba(108,99,255,0.06)', border: '1px solid rgba(108,99,255,0.15)', borderRadius: 12, padding: 16 }}>
                  <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', fontSize: 13 }}>
                    <span style={{ color: 'var(--sa-muted)' }}>Status: <strong style={{ color: 'var(--sa-text)' }}>{data.liveData.status}</strong></span>
                    {data.liveData.currentPeriodEnd && (
                      <span style={{ color: 'var(--sa-muted)' }}>Next billing: <strong style={{ color: 'var(--sa-text)' }}>{fmtDate(data.liveData.currentPeriodEnd)}</strong></span>
                    )}
                    {data.liveData.lastPayment && (
                      <span style={{ color: 'var(--sa-muted)' }}>Last payment: <strong style={{ color: 'var(--sa-accent2)' }}>${data.liveData.lastPayment.amount?.value} {data.liveData.lastPayment.amount?.currency_code}</strong></span>
                    )}
                  </div>

                  {/* Stripe invoices */}
                  {data.liveData.invoices?.length > 0 && (
                    <div style={{ marginTop: 16 }}>
                      <div style={{ fontSize: 11, color: 'var(--sa-muted)', marginBottom: 8 }}>Recent Invoices</div>
                      <div className="sa-invoice-list">
                        {data.liveData.invoices.map((inv, i) => (
                          <div key={i} className="sa-invoice-item">
                            <span style={{ fontFamily: 'monospace', fontSize: 11 }}>{inv.id?.slice(0, 20)}</span>
                            <span><SubStatus status={inv.status} /></span>
                            <span>{fmtDate(inv.paidAt)}</span>
                            <span className="sa-invoice-amount">{fmt(inv.amount)}</span>
                            {inv.url && <a href={inv.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--sa-accent)', fontSize: 11 }}>View ↗</a>}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* DB Invoice History */}
            <div style={{ marginBottom: 24 }}>
              <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--sa-muted)', marginBottom: 12 }}>Payment History</div>
              {(data.subscription?.invoices || []).length === 0 ? (
                <p style={{ color: 'var(--sa-muted)', fontSize: 13 }}>No invoices on record.</p>
              ) : (
                <div className="sa-invoice-list">
                  {[...(data.subscription.invoices)].reverse().map((inv, i) => (
                    <div key={i} className="sa-invoice-item">
                      <span style={{ fontFamily: 'monospace', fontSize: 11 }}>{inv.invoiceId?.slice(0, 20)}</span>
                      <span style={{ color: 'var(--sa-muted)', fontSize: 11 }}>{fmtDate(inv.paidAt)}</span>
                      <span className="sa-invoice-amount">{fmt(inv.amount)}</span>
                      {inv.hostedUrl && <a href={inv.hostedUrl} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--sa-accent)', fontSize: 11 }}>View ↗</a>}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Service Hold Controls */}
            <div style={{ borderTop: '1px solid var(--sa-border)', paddingTop: 20, display: 'flex', gap: 10 }}>
              {data.user?.isSuspended ? (
                <button className="sa-btn sa-btn-success" onClick={() => hold(false)}>▶ Restore Service</button>
              ) : (
                <button className="sa-btn sa-btn-danger" onClick={() => hold(true)}>⏸ Hold Service</button>
              )}
              <button className="sa-btn sa-btn-ghost" onClick={() => onClose(false)}>Close</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function SAPayments({ showAlert }) {
  const [data, setData] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [billingModal, setBilling] = useState(null);
  const LIMIT = 15;

  const load = useCallback(async (pg = 1) => {
    setLoading(true);
    try {
      const r = await fetch(`${API}/api/super-admin/payments?page=${pg}&limit=${LIMIT}`, { headers: ah() });
      const d = await r.json();
      setData(d.payments || []);
      setTotal(d.total || 0);
    } catch { /* network */ }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(page); }, [load, page]);

  const hold = async (id, currentHeld) => {
    const holdVal = !currentHeld;
    const r = await fetch(`${API}/api/super-admin/tenants/${id}/hold`, {
      method: 'PATCH', headers: ah(), body: JSON.stringify({ hold: holdVal }),
    });
    if (r.ok) {
      setData(prev => prev.map(t => t._id === id ? { ...t, isSuspended: holdVal } : t));
      showAlert('success', holdVal ? '⏸ Service held.' : '▶ Service restored.');
    } else showAlert('error', 'Failed.');
  };

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const activeCount = data.filter(t => t.subscriptionStatus === 'active').length;
  const overdueCount = data.filter(t => t.subscriptionStatus === 'past_due').length;
  const heldCount = data.filter(t => t.isSuspended).length;
  const monthPaidCount = data.filter(t => {
    const inv = t.subscription?.invoices || [];
    return inv.some(i => new Date(i.paidAt) >= monthStart);
  }).length;
  const totalMRR = data.filter(t => t.subscriptionStatus === 'active').reduce((s, t) => s + (PLAN_MRR[t.planTier] || 0), 0);
  const totalPages = Math.ceil(total / LIMIT);

  return (
    <div>
      {billingModal && (
        <TenantBillingModal
          tenantId={billingModal.id}
          tenantName={billingModal.name}
          showAlert={showAlert}
          onClose={(reload) => { setBilling(null); if (reload) load(page); }}
        />
      )}

      <div className="sa-metrics" style={{ marginBottom: 24 }}>
        {[
          { icon: '💰', label: 'Est. MRR', val: fmtMoney(totalMRR), bg: 'rgba(46,213,115,0.15)' },
          { icon: '✅', label: 'Active', val: activeCount, bg: 'rgba(108,99,255,0.15)' },
          { icon: '📅', label: 'Paid This Month', val: monthPaidCount, bg: 'rgba(0,212,170,0.15)' },
          { icon: '⚠️', label: 'Past Due', val: overdueCount, bg: 'rgba(255,165,2,0.15)' },
          { icon: '⏸', label: 'Held', val: heldCount, bg: 'rgba(255,71,87,0.15)' },
          { icon: '🏢', label: 'Total', val: total, bg: 'rgba(255,255,255,0.06)' },
        ].map(({ icon, label, val, bg }) => (
          <div key={label} className="sa-metric-card">
            <div className="sa-metric-icon" style={{ background: bg }}>{icon}</div>
            <div><div className="sa-metric-label">{label}</div><div className="sa-metric-value">{val}</div></div>
          </div>
        ))}
      </div>

      <div className="sa-section">
        <div className="sa-section-header">
          <span className="sa-section-title">💳 Per-Tenant Payment Status</span>
          <button className="sa-btn sa-btn-ghost" style={{ fontSize: 12 }} onClick={() => load(page)}>↻ Refresh</button>
        </div>

        {loading ? <div className="sa-loading-dots"><span /><span /><span /></div>
          : data.length === 0 ? <div className="sa-empty">No tenants found.</div>
            : (
              <>
                <div className="sa-table-wrap">
                  <table className="sa-table">
                    <thead>
                      <tr>
                        <th>Tenant</th>
                        <th>Plan</th>
                        <th>Gateway</th>
                        <th>Sub Status</th>
                        <th>This Month</th>
                        <th>Last Payment</th>
                        <th>Next Billing</th>
                        <th>Overdue</th>
                        <th>Service</th>
                        <th>Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.map(t => {
                        const inv = t.subscription?.invoices || [];
                        const lastInv = inv.length ? inv[inv.length - 1] : null;
                        const thisMonthPaid = inv.some(i => new Date(i.paidAt) >= monthStart);
                        const periodEnd = t.subscription?.currentPeriodEnd;
                        return (
                          <tr key={t._id}>
                            <td>
                              <div style={{ fontWeight: 600, color: 'var(--sa-text)' }}>{t.name}</div>
                              <div style={{ fontSize: 11, color: 'var(--sa-muted)' }}>{t.email}</div>
                            </td>
                            <td><span className={`tier-badge ${t.planTier}`}>{t.planTier}</span></td>
                            <td style={{ fontSize: 12, color: 'var(--sa-muted)', textTransform: 'capitalize' }}>{t.paymentGateway || '—'}</td>
                            <td><SubStatus status={t.subscriptionStatus} /></td>
                            <td><ThisMonthBadge invoices={inv} /></td>
                            <td style={{ fontSize: 12 }}>
                              {lastInv ? (
                                <>
                                  <div style={{ color: 'var(--sa-accent2)', fontWeight: 600 }}>{fmt(lastInv.amount)}</div>
                                  <div style={{ color: 'var(--sa-muted)', fontSize: 11 }}>{fmtDate(lastInv.paidAt)}</div>
                                </>
                              ) : '—'}
                            </td>
                            <td style={{ fontSize: 12, color: periodEnd && new Date(periodEnd) < now ? 'var(--sa-error)' : 'var(--sa-muted)' }}>
                              {fmtDate(periodEnd)}
                            </td>
                            <td>
                              {t.overduedays > 0
                                ? <span className="overdue-badge">🔴 {t.overduedays}d</span>
                                : <span style={{ fontSize: 12, color: 'var(--sa-muted)' }}>—</span>}
                            </td>
                            <td>
                              {t.isSuspended
                                ? <button className="sa-btn sa-btn-success" style={{ padding: '4px 10px', fontSize: 11 }} onClick={() => hold(t._id, true)}>▶ Restore</button>
                                : <button className="sa-btn sa-btn-danger" style={{ padding: '4px 10px', fontSize: 11 }} onClick={() => hold(t._id, false)}>⏸ Hold</button>}
                            </td>
                            <td>
                              <button className="sa-btn sa-btn-ghost" style={{ padding: '4px 10px', fontSize: 11 }} onClick={() => setBilling({ id: t._id, name: t.name })}>
                                📋 Billing
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {totalPages > 1 && (
                  <div className="sa-pagination">
                    <button className="sa-btn sa-btn-ghost" disabled={page === 1} onClick={() => setPage(p => p - 1)}>← Prev</button>
                    <span>Page {page} / {totalPages}</span>
                    <button className="sa-btn sa-btn-ghost" disabled={page === totalPages} onClick={() => setPage(p => p + 1)}>Next →</button>
                  </div>
                )}
              </>
            )}
      </div>
    </div>
  );
}
