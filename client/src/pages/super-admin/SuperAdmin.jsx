// client/src/pages/super-admin/SuperAdmin.jsx
import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import SAPayments from './SAPayments';
import SAPlans from './SAPlans';
import SAEnquiries from './SAEnquiries';
import SAGateway from './SAGateway';
import SABlog from './SABlog';
import SASEO from './SASEO';
import './SuperAdmin.css';

// [Hydrogen 4] Original: const API = import.meta.env.VITE_BACKEND_URL || 'https://byocdialer.nksny.com';
const API = import.meta.env.VITE_BACKEND_URL || '';
const ah = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` });
const PLAN_MRR = { starter: 29, professional: 79, enterprise: 199 };

function MetricCard({ icon, label, value, bg }) {
  return (
    <div className="sa-metric-card">
      <div className="sa-metric-icon" style={{ background: bg }}><span>{icon}</span></div>
      <div><div className="sa-metric-label">{label}</div><div className="sa-metric-value">{value}</div></div>
    </div>
  );
}

const TABS = [
  { id: 'overview', label: '🏠 Overview' },
  { id: 'payments', label: '💳 Payments' },
  { id: 'gateway', label: '🔗 Gateway' },
  { id: 'plans', label: '📋 Plan Settings' },
  { id: 'enquiries', label: '📬 Enquiries' },
  { id: 'blog',  label: '✍️ Blog Manager' },
  { id: 'seo',   label: '🔍 SEO Settings' },
];

const SuperAdmin = () => {
  const navigate = useNavigate();
  const user = (() => { try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; } })();

  const [tab, setTab] = useState('overview');
  const [metrics, setMetrics] = useState(null);
  const [tenants, setTenants] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [alert, setAlert] = useState(null);
  const [showProv, setShowProv] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', phone: '', loginType: 'email', planTier: 'starter', maxAgents: '', sendEmail: true, paymentGateway: 'manual', amountPaid: '', paymentNote: '', addInvoice: false });
  const [formLoading, setFormLoading] = useState(false);
  const [pwModal, setPwModal] = useState(null);
  const [pwResult, setPwResult] = useState(null);
  const [pwLoading, setPwLoading] = useState(false);
  const [customPw, setCustomPw] = useState('');
  const [newEnqCount, setNewEnqCount] = useState(0);
  const [billModal, setBillModal] = useState(null); // { id, name, email, subscription, ... }
  const [billForm, setBillForm] = useState({});
  const [billLoading, setBillLoading] = useState(false);
  const [deleteModal, setDeleteModal] = useState(null); // { _id, name, email/username }
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);
  const LIMIT = 15;

  const showAlert = (type, msg) => { setAlert({ type, msg }); setTimeout(() => setAlert(null), 5000); };

  const fetchMetrics = useCallback(async () => {
    try {
      const r = await fetch(`${API}/api/super-admin/metrics`, { headers: ah() });
      if (r.status === 401 || r.status === 403) { navigate('/auth-login'); return; }
      setMetrics(await r.json());
    } catch { /* silent */ }
  }, [navigate]);

  const fetchTenants = useCallback(async (pg = 1) => {
    setLoading(true);
    try {
      const r = await fetch(`${API}/api/super-admin/tenants?page=${pg}&limit=${LIMIT}`, { headers: ah() });
      const d = await r.json();
      setTenants(d.tenants || []);
      setTotalCount(d.total || 0);
    } catch { /* network */ }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { fetchMetrics(); fetchTenants(page); }, [fetchMetrics, fetchTenants, page]);

  const handleSuspend = async (id, isSuspended) => {
    const suspend = !isSuspended;
    try {
      const r = await fetch(`${API}/api/super-admin/tenants/${id}/suspend`, {
        method: 'PATCH', headers: ah(), body: JSON.stringify({ suspend }),
      });
      if (r.ok) { setTenants(p => p.map(t => t._id === id ? { ...t, isSuspended: suspend } : t)); showAlert('success', suspend ? 'Tenant suspended.' : 'Tenant reactivated.'); }
      else { const e = await r.json(); showAlert('error', e.message); }
    } catch { showAlert('error', 'Network error.'); }
  };

  const handlePlanChange = async (id, planTier) => {
    try {
      const r = await fetch(`${API}/api/super-admin/tenants/${id}/plan`, {
        method: 'PATCH', headers: ah(), body: JSON.stringify({ planTier }),
      });
      if (r.ok) { setTenants(p => p.map(t => t._id === id ? { ...t, planTier } : t)); showAlert('success', 'Plan updated.'); }
      else { const e = await r.json(); showAlert('error', e.message); }
    } catch { showAlert('error', 'Network error.'); }
  };

  const handleProvision = async (e) => {
    e.preventDefault(); setFormLoading(true); setAlert(null);
    try {
      const payload = {
        name: form.name,
        planTier: form.planTier,
        sendEmail: form.sendEmail,
        paymentGateway: form.paymentGateway,
        ...(form.loginType === 'email' ? { email: form.email } : { phone: form.phone }),
        ...(form.maxAgents ? { maxAgents: parseInt(form.maxAgents, 10) } : {}),
      };
      const r = await fetch(`${API}/api/super-admin/tenants`, { method: 'POST', headers: ah(), body: JSON.stringify(payload) });
      const d = await r.json();
      if (r.ok) {
        // After provisioning, if amount was entered, also record the billing
        if (d.user?._id && (form.amountPaid || form.paymentNote)) {
          await fetch(`${API}/api/super-admin/tenants/${d.user._id}/billing`, {
            method: 'PATCH', headers: ah(),
            body: JSON.stringify({
              gateway: form.paymentGateway,
              status: 'active',
              amountPaid: form.amountPaid ? parseFloat(form.amountPaid) : undefined,
              paymentNote: form.paymentNote || undefined,
              addInvoice: form.amountPaid ? true : false,
              currency: 'usd',
            }),
          });
        }
        const msg = form.loginType === 'phone'
          ? `✅ Tenant "${d.user?.name}" provisioned! Login: ${d.loginIdentifier} | Password: ${d.tempPassword}`
          : `✅ Tenant "${d.user?.name}" provisioned!`;
        showAlert('success', msg);
        setForm({ name: '', email: '', phone: '', loginType: 'email', planTier: 'starter', maxAgents: '', sendEmail: true, paymentGateway: 'manual', amountPaid: '', paymentNote: '', addInvoice: false });
        setShowProv(false); fetchTenants(1); fetchMetrics();
      } else { showAlert('error', d.message || 'Provisioning failed.'); }
    } catch { showAlert('error', 'Network error.'); }
    finally { setFormLoading(false); }
  };

  const openBillModal = (t) => {
    setBillModal(t);
    setBillForm({
      gateway: t.paymentGateway || 'manual',
      status: t.subscriptionStatus || 'active',
      planTier: t.planTier || 'starter',
      periodStart: t.subscription?.currentPeriodStart ? new Date(t.subscription.currentPeriodStart).toISOString().slice(0, 10) : '',
      periodEnd: t.subscription?.currentPeriodEnd ? new Date(t.subscription.currentPeriodEnd).toISOString().slice(0, 10) : '',
      amountPaid: '',
      currency: 'usd',
      paymentNote: t.subscription?.paymentNote || '',
      addInvoice: false,
    });
  };

  const handleUpdateBilling = async () => {
    if (!billModal) return;
    setBillLoading(true);
    try {
      const r = await fetch(`${API}/api/super-admin/tenants/${billModal._id}/billing`, {
        method: 'PATCH', headers: ah(),
        body: JSON.stringify({
          gateway: billForm.gateway,
          status: billForm.status,
          planTier: billForm.planTier,
          periodStart: billForm.periodStart || undefined,
          periodEnd: billForm.periodEnd || undefined,
          amountPaid: billForm.amountPaid ? parseFloat(billForm.amountPaid) : undefined,
          currency: billForm.currency,
          paymentNote: billForm.paymentNote || undefined,
          addInvoice: billForm.addInvoice,
        }),
      });
      const d = await r.json();
      if (r.ok) {
        showAlert('success', `✅ Billing updated for ${billModal.name}`);
        setBillModal(null);
        fetchTenants(page);
        fetchMetrics();
      } else { showAlert('error', d.message || 'Billing update failed.'); }
    } catch { showAlert('error', 'Network error.'); }
    finally { setBillLoading(false); }
  };

  const handleResetPw = async () => {
    if (!pwModal) return; setPwLoading(true); setPwResult(null);
    try {
      const r = await fetch(`${API}/api/super-admin/tenants/${pwModal.id}/reset-password`, {
        method: 'POST', headers: ah(), body: JSON.stringify(customPw ? { password: customPw } : {}),
      });
      const d = await r.json();
      if (r.ok) { setPwResult(d); } else { showAlert('error', d.message || 'Reset failed.'); setPwModal(null); }
    } catch { showAlert('error', 'Network error.'); }
    finally { setPwLoading(false); }
  };

  const closePw = () => { setPwModal(null); setPwResult(null); setCustomPw(''); };
  const totalPages = Math.ceil(totalCount / LIMIT);

  const handleDeleteTenant = async () => {
    if (!deleteModal) return;
    setDeleteLoading(true);
    try {
      const r = await fetch(`${API}/api/super-admin/tenants/${deleteModal._id}`, {
        method: 'DELETE', headers: ah(),
      });
      const d = await r.json();
      if (r.ok) {
        showAlert('success', `🗑️ ${d.message}`);
        setTenants(p => p.filter(t => t._id !== deleteModal._id));
        setTotalCount(c => c - 1);
        setDeleteModal(null);
        setDeleteConfirm('');
        fetchMetrics();
      } else {
        showAlert('error', d.message || 'Deletion failed.');
      }
    } catch { showAlert('error', 'Network error.'); }
    finally { setDeleteLoading(false); }
  };

  return (
    <div className="sa-root">

      {/* Password Reset Modal */}
      {pwModal && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 500, background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div style={{ background: 'var(--sa-card)', border: '1px solid var(--sa-border)', borderRadius: 20, padding: 32, width: '100%', maxWidth: 460, boxShadow: '0 24px 80px rgba(0,0,0,0.6)' }}>
            {!pwResult ? (
              <>
                <h3 style={{ margin: '0 0 6px', color: '#fff', fontSize: 18 }}>🔑 Reset Password</h3>
                <p style={{ margin: '0 0 20px', color: 'var(--sa-muted)', fontSize: 13 }}>For <strong style={{ color: 'var(--sa-text)' }}>{pwModal.name}</strong> ({pwModal.email})</p>
                <div className="sa-form-group" style={{ marginBottom: 16 }}>
                  <label>New Password (blank = auto-generate)</label>
                  <input type="text" placeholder="Auto-generate" value={customPw} onChange={e => setCustomPw(e.target.value)} />
                </div>
                <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                  <button className="sa-btn sa-btn-ghost" onClick={closePw}>Cancel</button>
                  <button className="sa-btn sa-btn-primary" onClick={handleResetPw} disabled={pwLoading}>{pwLoading ? 'Resetting…' : '🔑 Confirm Reset'}</button>
                </div>
              </>
            ) : (
              <>
                <h3 style={{ margin: '0 0 12px', color: 'var(--sa-success)' }}>✅ Password Reset!</h3>
                <div style={{ background: 'var(--sa-bg)', border: '1px solid var(--sa-border)', borderRadius: 10, padding: '14px 18px', marginBottom: 16 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 8 }}>
                    <span style={{ color: 'var(--sa-muted)' }}>Email</span><strong>{pwResult.email}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                    <span style={{ color: 'var(--sa-muted)', fontSize: 13 }}>Password</span>
                    <code style={{ fontSize: 16, fontWeight: 700, color: 'var(--sa-accent)', background: 'rgba(108,99,255,0.1)', padding: '4px 10px', borderRadius: 6 }}>{pwResult.newPassword}</code>
                  </div>
                </div>
                <button className="sa-btn sa-btn-primary" style={{ width: '100%', justifyContent: 'center', marginBottom: 8 }} onClick={() => navigator.clipboard.writeText(pwResult.newPassword)}>📋 Copy Password</button>
                <button className="sa-btn sa-btn-ghost" style={{ width: '100%', justifyContent: 'center' }} onClick={closePw}>Close</button>
              </>
            )}
          </div>
        </div>
      )}

      {/* 🗑️ Delete Tenant Confirmation Modal */}
      {deleteModal && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 502, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div style={{ background: 'var(--sa-card)', border: '1px solid rgba(255,71,87,0.4)', borderRadius: 20, padding: 32, width: '100%', maxWidth: 460, boxShadow: '0 24px 80px rgba(255,71,87,0.25)' }}>
            <div style={{ fontSize: 40, textAlign: 'center', marginBottom: 12 }}>⚠️</div>
            <h3 style={{ margin: '0 0 8px', color: '#ff4757', fontSize: 20, textAlign: 'center' }}>Delete Tenant</h3>
            <p style={{ margin: '0 0 20px', color: 'var(--sa-muted)', fontSize: 13, textAlign: 'center', lineHeight: 1.6 }}>
              This will <strong style={{ color: '#ff4757' }}>permanently delete</strong> all data for<br />
              <strong style={{ color: 'var(--sa-text)' }}>{deleteModal.name}</strong> including their database, campaigns, contacts, and call logs.<br />
              <span style={{ color: '#ff4757' }}>This cannot be undone.</span>
            </p>
            <div className="sa-form-group" style={{ marginBottom: 20 }}>
              <label style={{ color: 'var(--sa-muted)', fontSize: 12 }}>
                Type <strong style={{ color: 'var(--sa-text)' }}>{deleteModal.name}</strong> to confirm:
              </label>
              <input
                type="text"
                placeholder={deleteModal.name}
                value={deleteConfirm}
                onChange={e => setDeleteConfirm(e.target.value)}
                style={{ borderColor: deleteConfirm === deleteModal.name ? '#ff4757' : undefined }}
                autoFocus
              />
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="sa-btn sa-btn-ghost" style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => { setDeleteModal(null); setDeleteConfirm(''); }}
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteTenant}
                disabled={deleteConfirm !== deleteModal.name || deleteLoading}
                style={{
                  flex: 1, padding: '10px 0', borderRadius: 10, border: 'none',
                  background: deleteConfirm === deleteModal.name ? '#ff4757' : 'rgba(255,71,87,0.2)',
                  color: deleteConfirm === deleteModal.name ? '#fff' : 'rgba(255,255,255,0.3)',
                  fontWeight: 700, fontSize: 14, cursor: deleteConfirm === deleteModal.name ? 'pointer' : 'not-allowed',
                  transition: 'all 0.2s',
                }}
              >
                {deleteLoading ? 'Deleting…' : '🗑️ Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 💳 Billing Edit Modal */}
      {billModal && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 501, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div style={{ background: 'var(--sa-card)', border: '1px solid var(--sa-border)', borderRadius: 20, padding: 32, width: '100%', maxWidth: 560, boxShadow: '0 24px 80px rgba(0,0,0,0.7)', maxHeight: '90vh', overflowY: 'auto' }}>
            <h3 style={{ margin: '0 0 4px', color: '#fff', fontSize: 18 }}>💳 Edit Billing</h3>
            <p style={{ margin: '0 0 24px', color: 'var(--sa-muted)', fontSize: 13 }}>
              <strong style={{ color: 'var(--sa-text)' }}>{billModal.name}</strong>
              &nbsp;·&nbsp;{billModal.username ? `📱 ${billModal.username}` : billModal.email}
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
              {/* Payment Method */}
              <div className="sa-form-group">
                <label>Payment Method</label>
                <select value={billForm.gateway} onChange={e => setBillForm(f => ({ ...f, gateway: e.target.value }))}>
                  <option value="manual">Manual</option>
                  <option value="cash">💵 Cash</option>
                  <option value="bank_transfer">🏦 Bank Transfer</option>
                  <option value="crypto">🪙 Crypto</option>
                  <option value="paypal">🅿️ PayPal</option>
                  <option value="stripe">💳 Stripe</option>
                  <option value="other">Other</option>
                </select>
              </div>

              {/* Subscription Status */}
              <div className="sa-form-group">
                <label>Subscription Status</label>
                <select value={billForm.status} onChange={e => setBillForm(f => ({ ...f, status: e.target.value }))}>
                  <option value="active">✅ Active</option>
                  <option value="trialing">🔄 Trialing</option>
                  <option value="past_due">⚠️ Past Due</option>
                  <option value="canceled">❌ Canceled</option>
                  <option value="inactive">⏸️ Inactive</option>
                </select>
              </div>

              {/* Plan */}
              <div className="sa-form-group">
                <label>Plan Tier</label>
                <select value={billForm.planTier} onChange={e => setBillForm(f => ({ ...f, planTier: e.target.value }))}>
                  <option value="starter">🔵 Starter</option>
                  <option value="professional">🟢 Professional</option>
                  <option value="enterprise">🟣 Enterprise</option>
                </select>
              </div>

              {/* Currency */}
              <div className="sa-form-group">
                <label>Currency</label>
                <select value={billForm.currency} onChange={e => setBillForm(f => ({ ...f, currency: e.target.value }))}>
                  <option value="usd">USD ($)</option>
                  <option value="eur">EUR (€)</option>
                  <option value="gbp">GBP (£)</option>
                  <option value="inr">INR (₹)</option>
                  <option value="cad">CAD (CA$)</option>
                  <option value="aud">AUD (A$)</option>
                </select>
              </div>

              {/* Billing period */}
              <div className="sa-form-group">
                <label>Period Start</label>
                <input type="date" value={billForm.periodStart} onChange={e => setBillForm(f => ({ ...f, periodStart: e.target.value }))} />
              </div>
              <div className="sa-form-group">
                <label>Period End</label>
                <input type="date" value={billForm.periodEnd} onChange={e => setBillForm(f => ({ ...f, periodEnd: e.target.value }))} />
              </div>

              {/* Amount + record as invoice */}
              <div className="sa-form-group">
                <label>Amount Paid (USD)</label>
                <input type="number" min="0" step="0.01" placeholder="e.g. 79.00"
                  value={billForm.amountPaid}
                  onChange={e => setBillForm(f => ({ ...f, amountPaid: e.target.value }))} />
              </div>
              <div className="sa-form-group" style={{ justifyContent: 'flex-end', paddingTop: 22 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', textTransform: 'none', letterSpacing: 0, fontSize: 13, color: 'var(--sa-text)' }}>
                  <label className="sa-toggle">
                    <input type="checkbox" checked={billForm.addInvoice} onChange={e => setBillForm(f => ({ ...f, addInvoice: e.target.checked }))} />
                    <span className="sa-slider" />
                  </label>
                  Record as invoice entry
                </label>
              </div>

              {/* Note — full width */}
              <div className="sa-form-group" style={{ gridColumn: '1 / -1' }}>
                <label>Payment Note / Reference</label>
                <input type="text" placeholder="e.g. Cash paid in person · Receipt #42 · Wire ref: TXN123"
                  value={billForm.paymentNote}
                  onChange={e => setBillForm(f => ({ ...f, paymentNote: e.target.value }))} />
                <small style={{ color: 'var(--sa-muted)', fontSize: 11, marginTop: 4, display: 'block' }}>Saved as a note against this subscription. Visible here in SuperAdmin.</small>
              </div>
            </div>

            {/* Current note display */}
            {billModal.subscription?.paymentNote && (
              <div style={{ marginTop: 12, padding: '10px 14px', background: 'rgba(108,99,255,0.08)', border: '1px solid rgba(108,99,255,0.2)', borderRadius: 10, fontSize: 12, color: 'var(--sa-muted)' }}>
                <strong style={{ color: 'var(--sa-text)' }}>Previous note:</strong> {billModal.subscription.paymentNote}
              </div>
            )}

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 24 }}>
              <button className="sa-btn sa-btn-ghost" onClick={() => setBillModal(null)}>Cancel</button>
              <button className="sa-btn sa-btn-primary" onClick={handleUpdateBilling} disabled={billLoading}>
                {billLoading ? 'Saving…' : '💾 Save Billing'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top Bar */}
      <header className="sa-topbar">
        {/* [Hydrogen 4] Original: <div className="sa-topbar-brand">⚡ <span>CloudDialer</span> <span style={{ color: 'rgba(255,255,255,0.2)', margin: '0 4px' }}>/</span> <span style={{ fontSize: 14, fontWeight: 500, color: 'rgba(255,255,255,0.6)' }}>Super Admin</span></div> */}
        <div className="sa-topbar-brand">⚡ <span>NovaDial</span> <span style={{ color: 'rgba(255,255,255,0.2)', margin: '0 4px' }}>/</span> <span style={{ fontSize: 14, fontWeight: 500, color: 'rgba(255,255,255,0.6)' }}>Super Admin</span></div>
        <div className="sa-topbar-right">
          <span>Logged in as <strong>{user.name || user.email}</strong></span>
          <button className="sa-topbar-logout" onClick={() => { localStorage.removeItem('token'); localStorage.removeItem('user'); navigate('/auth-login'); }}>Logout</button>
        </div>
      </header>

      {/* Tabs */}
      <div className="sa-tabs">
        {TABS.map(t => (
          <button key={t.id} className={`sa-tab${tab === t.id ? ' active' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
            {t.id === 'enquiries' && newEnqCount > 0 && <span className="sa-tab-badge">{newEnqCount}</span>}
          </button>
        ))}
      </div>

      {/* Main */}
      <main className="sa-main">
        {alert && <div className={`sa-alert ${alert.type}`}>{alert.type === 'success' ? '✅' : '❌'} {alert.msg}</div>}

        {/* ── OVERVIEW TAB ── */}
        {tab === 'overview' && (
          <>
            <div className="sa-metrics">
              <MetricCard icon="🏢" label="Total Tenants" value={metrics?.totalAdmins ?? '—'} bg="rgba(108,99,255,0.15)" />
              <MetricCard icon="✅" label="Active Tenants" value={metrics?.activeAdmins ?? '—'} bg="rgba(46,213,115,0.15)" />
              <MetricCard icon="⏸️" label="Suspended" value={metrics?.suspendedAdmins ?? '—'} bg="rgba(255,71,87,0.15)" />
              <MetricCard icon="💰" label="MRR (USD)" value={metrics ? `$${metrics.mrr.toLocaleString()}` : '—'} bg="rgba(0,212,170,0.15)" />
            </div>

            {/* Provision Form */}
            <div className="sa-section" style={{ marginBottom: 24 }}>
              <div className="sa-section-header">
                <span className="sa-section-title">✚ Manual Tenant Provisioning</span>
                <button className={`sa-btn ${showProv ? 'sa-btn-ghost' : 'sa-btn-primary'}`} onClick={() => setShowProv(p => !p)}>
                  {showProv ? '✕ Cancel' : '+ New Tenant'}
                </button>
              </div>
              {showProv && (
                <form className="sa-provision-form" onSubmit={handleProvision}>
                  <div className="sa-form-grid">
                    <div className="sa-form-group">
                      <label>Full Name</label>
                      <input id="prov-name" type="text" placeholder="Jane Smith" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required />
                    </div>

                    {/* Login type toggle */}
                    <div className="sa-form-group">
                      <label>Login Type</label>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button type="button"
                          onClick={() => setForm(f => ({ ...f, loginType: 'email' }))}
                          style={{
                            flex: 1, padding: '8px 0', borderRadius: 8, border: '1px solid',
                            borderColor: form.loginType === 'email' ? 'var(--sa-accent)' : 'var(--sa-border)',
                            background: form.loginType === 'email' ? 'rgba(108,99,255,0.15)' : 'transparent',
                            color: form.loginType === 'email' ? 'var(--sa-accent)' : 'var(--sa-muted)',
                            fontWeight: 600, cursor: 'pointer', fontSize: 13,
                          }}>
                          📧 Email
                        </button>
                        <button type="button"
                          onClick={() => setForm(f => ({ ...f, loginType: 'phone' }))}
                          style={{
                            flex: 1, padding: '8px 0', borderRadius: 8, border: '1px solid',
                            borderColor: form.loginType === 'phone' ? 'var(--sa-accent)' : 'var(--sa-border)',
                            background: form.loginType === 'phone' ? 'rgba(108,99,255,0.15)' : 'transparent',
                            color: form.loginType === 'phone' ? 'var(--sa-accent)' : 'var(--sa-muted)',
                            fontWeight: 600, cursor: 'pointer', fontSize: 13,
                          }}>
                          📱 Phone Number
                        </button>
                      </div>
                    </div>

                    {form.loginType === 'email' ? (
                      <div className="sa-form-group">
                        <label>Email Address</label>
                        <input id="prov-email" type="email" placeholder="jane@company.com" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} required />
                      </div>
                    ) : (
                      <div className="sa-form-group">
                        <label>Phone Number (login identifier)</label>
                        <input id="prov-phone" type="tel" placeholder="+12345678900" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} required />
                        <small style={{ color: 'var(--sa-muted)', fontSize: 11, marginTop: 4, display: 'block' }}>
                          Client will log in with this phone number. No email needed.
                        </small>
                      </div>
                    )}

                    <div className="sa-form-group">
                      <label>Plan Tier</label>
                      <select value={form.planTier} onChange={e => setForm(f => ({ ...f, planTier: e.target.value }))}>
                        <option value="starter">🔵 Starter — 5 agents, 3 campaigns</option>
                        <option value="professional">🟢 Professional — 25 agents, 15 campaigns</option>
                        <option value="enterprise">🟣 Enterprise — Unlimited</option>
                      </select>
                    </div>

                    <div className="sa-form-group">
                      <label>Max Agents Override <span style={{ fontWeight: 400, color: 'var(--sa-muted)', fontSize: 11 }}>(blank = plan default)</span></label>
                      <input type="number" min="1" max="9999" placeholder={form.planTier === 'starter' ? '5' : form.planTier === 'professional' ? '25' : '999'}
                        value={form.maxAgents}
                        onChange={e => setForm(f => ({ ...f, maxAgents: e.target.value }))} />
                      <small style={{ color: 'var(--sa-muted)', fontSize: 11, marginTop: 4, display: 'block' }}>Override the plan's default agent cap for this specific client.</small>
                    </div>

                    {/* Payment method at provisioning time */}
                    <div className="sa-form-group">
                      <label>Payment Method</label>
                      <select value={form.paymentGateway} onChange={e => setForm(f => ({ ...f, paymentGateway: e.target.value }))}>
                        <option value="manual">Manual</option>
                        <option value="cash">💵 Cash</option>
                        <option value="bank_transfer">🏦 Bank Transfer</option>
                        <option value="crypto">🪙 Crypto</option>
                        <option value="paypal">🅿️ PayPal</option>
                        <option value="stripe">💳 Stripe</option>
                        <option value="other">Other</option>
                      </select>
                    </div>

                    <div className="sa-form-group">
                      <label>Amount Paid (optional)</label>
                      <input type="number" min="0" step="0.01" placeholder="e.g. 79.00"
                        value={form.amountPaid}
                        onChange={e => setForm(f => ({ ...f, amountPaid: e.target.value }))} />
                    </div>

                    <div className="sa-form-group" style={{ gridColumn: '1 / -1' }}>
                      <label>Payment Note / Reference (optional)</label>
                      <input type="text" placeholder="e.g. Cash receipt #42, wire ref TXN123"
                        value={form.paymentNote}
                        onChange={e => setForm(f => ({ ...f, paymentNote: e.target.value }))} />
                    </div>

                    {form.loginType === 'email' && (
                      <div className="sa-form-group" style={{ justifyContent: 'flex-end', paddingTop: 24 }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', textTransform: 'none', letterSpacing: 0, fontSize: 13, color: 'var(--sa-text)' }}>
                          <label className="sa-toggle">
                            <input type="checkbox" checked={form.sendEmail} onChange={e => setForm(f => ({ ...f, sendEmail: e.target.checked }))} />
                            <span className="sa-slider" />
                          </label>
                          Send welcome email
                        </label>
                      </div>
                    )}

                    <div className="sa-form-full sa-form-actions">
                      <button type="button" className="sa-btn sa-btn-ghost" onClick={() => setShowProv(false)}>Cancel</button>
                      <button id="btn-provision-submit" type="submit" className="sa-btn sa-btn-primary" disabled={formLoading}>{formLoading ? 'Provisioning…' : '⚡ Provision Tenant'}</button>
                    </div>
                  </div>
                </form>
              )}
            </div>

            {/* Tenants Table */}
            <div className="sa-section">
              <div className="sa-section-header">
                <span className="sa-section-title">🏢 All Tenants</span>
                <span className="sa-section-count">{totalCount} total</span>
              </div>
              {loading ? <div className="sa-loading-dots"><span /><span /><span /></div> : tenants.length === 0 ? (
                <div className="sa-empty">No tenants yet. Use the form above to add your first client.</div>
              ) : (
                <>
                  <div className="sa-table-wrap">
                    <table className="sa-table">
                      <thead><tr><th>Tenant</th><th>DB Name</th><th>Plan</th><th>Gateway</th><th>Sub Status</th><th>Since</th><th>Active</th></tr></thead>
                      <tbody>
                        {tenants.map(t => (
                          <tr key={t._id}>
                            <td>
                              <div style={{ fontWeight: 600, color: 'var(--sa-text)', marginBottom: 2 }}>{t.name}</div>
                              <div style={{ fontSize: 12, color: 'var(--sa-muted)' }}>
                                {t.username ? `📱 ${t.username}` : t.email}
                              </div>
                            </td>
                            <td><code style={{ fontSize: 11, background: 'rgba(255,255,255,0.05)', padding: '2px 8px', borderRadius: 4, color: 'var(--sa-accent2)' }}>{t.tenantDbName || `tenant_${t._id}`}</code></td>
                            <td>
                              <select value={t.planTier} onChange={e => handlePlanChange(t._id, e.target.value)} style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: 13, outline: 'none' }}>
                                <option value="starter">🔵 Starter</option>
                                <option value="professional">🟢 Professional</option>
                                <option value="enterprise">🟣 Enterprise</option>
                              </select>
                            </td>
                            <td style={{ fontSize: 12, color: 'var(--sa-muted)' }}>{t.paymentGateway || '—'}</td>
                            <td><span className={`status-badge ${t.subscriptionStatus || 'inactive'}`}>{t.subscriptionStatus || 'inactive'}</span></td>
                            <td style={{ fontSize: 12, color: 'var(--sa-muted)' }}>{t.createdAt ? new Date(t.createdAt).toLocaleDateString() : '—'}</td>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <label className="sa-toggle" title={t.isSuspended ? 'Click to reactivate' : 'Click to suspend'}>
                                  <input type="checkbox" className={t.isSuspended ? 'suspended' : ''} checked={!t.isSuspended} onChange={() => handleSuspend(t._id, t.isSuspended)} />
                                  <span className="sa-slider" />
                                </label>
                                <button className="sa-btn sa-btn-ghost" style={{ padding: '4px 10px', fontSize: 12 }} title="Reset password" onClick={() => { setPwModal({ id: t._id, email: t.email, name: t.name }); setPwResult(null); setCustomPw(''); }}>🔑</button>
                                <button className="sa-btn sa-btn-ghost" style={{ padding: '4px 10px', fontSize: 12 }} title="Edit billing" onClick={() => openBillModal(t)}>💳</button>
                                <button
                                  title="Delete tenant"
                                  onClick={() => { setDeleteModal(t); setDeleteConfirm(''); }}
                                  style={{ padding: '4px 10px', fontSize: 12, borderRadius: 8, border: '1px solid rgba(255,71,87,0.35)', background: 'rgba(255,71,87,0.08)', color: '#ff4757', cursor: 'pointer' }}
                                >🗑️</button>
                              </div>
                            </td>
                          </tr>
                        ))}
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
          </>
        )}

        {tab === 'payments' && <SAPayments showAlert={showAlert} />}
        {tab === 'gateway' && <SAGateway showAlert={showAlert} />}
        {tab === 'plans' && <SAPlans showAlert={showAlert} />}
        {tab === 'enquiries' && <SAEnquiries showAlert={showAlert} onCountChange={setNewEnqCount} />}
        {tab === 'blog'  && <SABlog showAlert={showAlert} />}
        {tab === 'seo'   && <SASEO  showAlert={showAlert} />}
      </main>
    </div>
  );
};

export default SuperAdmin;
