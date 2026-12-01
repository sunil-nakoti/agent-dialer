import { useState, useEffect, useCallback } from 'react';
import {
  Upload, Download, Trash2, ToggleLeft, ToggleRight,
  Phone, Check, X, Search, RefreshCw, XCircle, Plus,
  Forward, Copy, Info, Globe, Settings
} from 'lucide-react';
import apiClient from '../../../utils/apiClient';
import Swal from 'sweetalert2';

const fmt = (num) => {
  if (!num) return '';
  const d = num.replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1')
    return `+1 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}`;
  return num;
};

const getTenantId = () => {
  try { return JSON.parse(localStorage.getItem('user'))?._id || ''; } catch { return ''; }
};

const BASE_URL = (import.meta.env.VITE_BACKEND_URL || window.location.origin).replace(/\/$/, '');

export default function BulkvsNumbers() {
  const [numbers,      setNumbers]      = useState([]);
  const [stats,        setStats]        = useState({ total: 0, active: 0, inactive: 0 });
  const [total,        setTotal]        = useState(0);
  const [page,         setPage]         = useState(1);
  const [totalPages,   setTotalPages]   = useState(1);
  const [loading,      setLoading]      = useState(true);
  const [search,       setSearch]       = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selected,     setSelected]     = useState(new Set());
  const [message,      setMessage]      = useState(null);

  // Global forwarding config state
  const [fwdConfig,      setFwdConfig]      = useState({ globalForwardTo: '', globalRecording: false, labels: [], forwardingBreakdown: [] });
  const [globalFwdInput, setGlobalFwdInput] = useState('');
  const [globalFwdLabel, setGlobalFwdLabel] = useState('');
  const [globalRecInput, setGlobalRecInput] = useState(false);
  const [fwdSavingAll,   setFwdSavingAll]   = useState(false);

  // Import modal
  const [showImport,   setShowImport]   = useState(false);
  const [pasteText,    setPasteText]    = useState('');
  const [importLabel,  setImportLabel]  = useState('');
  const [importing,    setImporting]    = useState(false);
  const [preview,      setPreview]      = useState([]);
  const [previewCount, setPreviewCount] = useState(0);

  // Per-number forward modal
  const [showForward,  setShowForward]  = useState(false);
  const [fwdNum,       setFwdNum]       = useState(null);
  const [fwdTo,        setFwdTo]        = useState('');
  const [fwdRecord,    setFwdRecord]    = useState(false);
  const [fwdSaving,    setFwdSaving]    = useState(false);

  const tenantId         = getTenantId();
  const smsWebhookUrl    = `${BASE_URL}/api/sms/webhook?tenantId=${tenantId}`;
  const voiceWebhookUrl  = `${BASE_URL}/api/bulkvs-numbers/inbound-voice?tenantId=${tenantId}`;

  // ── Parse preview ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!pasteText) { setPreview([]); setPreviewCount(0); return; }
    const matches = pasteText.match(/(?:\+1\s?)?(?:\(\d{3}\)|\d{3})[\s.\-]?\d{3}[\s.\-]?\d{4}/g) || [];
    const parsed = []; const seen = new Set();
    matches.forEach(m => {
      const d = m.replace(/\D/g, '');
      let e = null;
      if (/^\d{10}$/.test(d)) e = `+1${d}`;
      else if (/^1\d{10}$/.test(d)) e = `+${d}`;
      if (e && !seen.has(e)) { seen.add(e); parsed.push(e); }
    });
    setPreview(parsed.slice(0, 8));
    setPreviewCount(parsed.length);
  }, [pasteText]);

  // ── Fetch numbers ─────────────────────────────────────────────────────────────
  const fetchNumbers = useCallback(async (p = page) => {
    setLoading(true);
    try {
      const res = await apiClient.get('/api/bulkvs-numbers', {
        params: { page: p, limit: 50, status: statusFilter !== 'all' ? statusFilter : undefined, search: search || undefined },
      });
      setNumbers(res.data.numbers || []);
      setStats(res.data.stats || { total: 0, active: 0, inactive: 0 });
      setTotal(res.data.total || 0);
      setTotalPages(res.data.totalPages || 1);
      setSelected(new Set());
    } catch (err) {
      setMessage({ type: 'error', text: err.response?.data?.message || 'Failed to load numbers.' });
    } finally { setLoading(false); }
  }, [page, statusFilter, search]);

  // ── Fetch global forwarding config ────────────────────────────────────────────
  const fetchFwdConfig = useCallback(async () => {
    try {
      const res = await apiClient.get('/api/bulkvs-numbers/forwarding-config');
      setFwdConfig(res.data);
      setGlobalFwdInput(res.data.globalForwardTo || '');
      setGlobalRecInput(res.data.globalRecording || false);
    } catch { /* non-critical */ }
  }, []);

  useEffect(() => { fetchNumbers(page); fetchFwdConfig(); }, [page, statusFilter]);

  // ── Set forwarding for ALL (or by label) ──────────────────────────────────────
  const handleSetForwardingAll = async () => {
    if (!globalFwdInput.trim()) {
      setMessage({ type: 'error', text: 'Enter a forwarding number first.' });
      return;
    }
    const scope = globalFwdLabel
      ? `all numbers with label "${globalFwdLabel}"`
      : `ALL ${stats.total} numbers`;

    const result = await Swal.fire({
      title: 'Set Call Forwarding',
      html: `Forward inbound calls on <strong>${scope}</strong> to:<br/><strong style="color:#a78bfa;font-size:1.1em">${globalFwdInput}</strong>`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Yes, set forwarding',
      confirmButtonColor: '#7c3aed',
      background: '#1f2937', color: '#e2e8f0',
    });
    if (!result.isConfirmed) return;

    setFwdSavingAll(true);
    try {
      const res = await apiClient.post('/api/bulkvs-numbers/set-forwarding-all', {
        forwardTo:       globalFwdInput.trim(),
        enableRecording: globalRecInput,
        label:           globalFwdLabel || undefined,
      });
      setMessage({ type: 'success', text: res.data.message });
      fetchFwdConfig();
      fetchNumbers(page);
    } catch (err) {
      setMessage({ type: 'error', text: err.response?.data?.message || 'Failed to set forwarding.' });
    } finally { setFwdSavingAll(false); }
  };

  // ── Import ────────────────────────────────────────────────────────────────────
  const handleImport = async () => {
    if (!pasteText.trim()) { setMessage({ type: 'error', text: 'Paste text with phone numbers.' }); return; }
    setImporting(true);
    try {
      const res = await apiClient.post('/api/bulkvs-numbers/import', { text: pasteText, label: importLabel || undefined });
      setMessage({ type: 'success', text: res.data.message });
      setShowImport(false); setPasteText(''); setImportLabel(''); setPreview([]);
      fetchNumbers(1); setPage(1);
    } catch (err) { setMessage({ type: 'error', text: err.response?.data?.message || 'Import failed.' }); }
    finally { setImporting(false); }
  };

  // ── Toggle single ─────────────────────────────────────────────────────────────
  const handleToggle = async (id) => {
    try {
      const res = await apiClient.patch(`/api/bulkvs-numbers/${id}/toggle`);
      setNumbers(prev => prev.map(n => n._id === id ? res.data.number : n));
    } catch { setMessage({ type: 'error', text: 'Failed to toggle.' }); }
  };

  // ── Delete single ─────────────────────────────────────────────────────────────
  const handleDelete = async (id, num) => {
    const r = await Swal.fire({ title: 'Delete?', text: `Remove ${fmt(num)}?`, icon: 'warning',
      showCancelButton: true, confirmButtonText: 'Delete', confirmButtonColor: '#dc2626',
      background: '#1f2937', color: '#e2e8f0' });
    if (!r.isConfirmed) return;
    try { await apiClient.delete(`/api/bulkvs-numbers/${id}`);
      setNumbers(prev => prev.filter(n => n._id !== id));
      setTotal(t => t - 1);
    } catch { setMessage({ type: 'error', text: 'Delete failed.' }); }
  };

  // ── Delete all ────────────────────────────────────────────────────────────────
  const handleDeleteAll = async () => {
    const r = await Swal.fire({ title: `Delete all ${stats.total}?`, text: 'Cannot be undone.', icon: 'warning',
      showCancelButton: true, confirmButtonText: 'Delete all', confirmButtonColor: '#dc2626',
      background: '#1f2937', color: '#e2e8f0' });
    if (!r.isConfirmed) return;
    try { const res = await apiClient.delete('/api/bulkvs-numbers/all');
      setMessage({ type: 'success', text: res.data.message }); fetchNumbers(1); setPage(1);
    } catch { setMessage({ type: 'error', text: 'Delete failed.' }); }
  };

  // ── Bulk toggle ───────────────────────────────────────────────────────────────
  const handleBulkToggle = async (status) => {
    if (selected.size === 0) return;
    try { await apiClient.post('/api/bulkvs-numbers/bulk-toggle', { ids: Array.from(selected), status });
      setMessage({ type: 'success', text: `Set ${selected.size} to ${status}.` }); fetchNumbers(page);
    } catch { setMessage({ type: 'error', text: 'Bulk update failed.' }); }
  };

  // ── Export ────────────────────────────────────────────────────────────────────
  const handleExport = async () => {
    try {
      const res = await apiClient.get('/api/bulkvs-numbers/export', { responseType: 'blob' });
      if (res.status === 204) { setMessage({ type: 'info', text: 'No active numbers.' }); return; }
      const url = window.URL.createObjectURL(new Blob([res.data], { type: 'text/csv' }));
      const a = document.createElement('a'); a.href = url; a.download = 'bulkvs_numbers.csv';
      document.body.appendChild(a); a.click(); a.remove(); window.URL.revokeObjectURL(url);
    } catch { setMessage({ type: 'error', text: 'Export failed.' }); }
  };

  // ── Per-number forward modal ──────────────────────────────────────────────────
  const openForward = (num) => {
    setFwdNum(num); setFwdTo(num.forwardTo || ''); setFwdRecord(num.enableRecording || false);
    setShowForward(true);
  };
  const saveForward = async () => {
    setFwdSaving(true);
    try {
      const res = await apiClient.patch(`/api/bulkvs-numbers/${fwdNum._id}`, {
        forwardTo: fwdTo.trim(), enableRecording: fwdRecord,
      });
      setNumbers(prev => prev.map(n => n._id === fwdNum._id ? res.data.number : n));
      setMessage({ type: 'success', text: `Forwarding saved for ${fmt(fwdNum.phoneNumber)}` });
      setShowForward(false);
    } catch (err) { setMessage({ type: 'error', text: err.response?.data?.message || 'Save failed.' }); }
    finally { setFwdSaving(false); }
  };

  // ── Clipboard ─────────────────────────────────────────────────────────────────
  const copy = (text) => { navigator.clipboard.writeText(text); setMessage({ type: 'success', text: 'Copied!' }); };

  // ── Select helpers ────────────────────────────────────────────────────────────
  const toggleSelect = (id) => setSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleSelectAll = () => selected.size === numbers.length ? setSelected(new Set()) : setSelected(new Set(numbers.map(n => n._id)));

  return (
    <div className="panel">

      {/* ── Stats ── */}
      <div className="stats-container" style={{ marginBottom: 16 }}>
        <div className="stat-card">
          <h3 className="stat-title">Total BulkVS Numbers</h3>
          <div className="stat-content"><span className="stat-number">{stats.total.toLocaleString()}</span><Phone className="stat-icon phone-icon" /></div>
        </div>
        <div className="stat-card">
          <h3 className="stat-title">Active (Dial-Ready)</h3>
          <div className="stat-content"><span className="stat-number">{stats.active.toLocaleString()}</span><Check className="stat-icon check-icon" /></div>
        </div>
        <div className="stat-card">
          <h3 className="stat-title">With Forwarding Set</h3>
          <div className="stat-content">
            <span className="stat-number">
              {fwdConfig.forwardingBreakdown
                .filter(b => b._id)
                .reduce((acc, b) => acc + b.count, 0)
                .toLocaleString()}
            </span>
            <Forward className="stat-icon" style={{ color: '#7c3aed' }} />
          </div>
        </div>
      </div>

      {/* ── Global Forwarding Config Panel ── */}
      <div style={{ background: 'rgba(15,23,42,0.6)', border: '1px solid rgba(124,58,237,0.3)', borderRadius: 12, padding: 20, marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
          <Globe size={18} color="#a78bfa" />
          <h3 style={{ color: '#e2e8f0', fontSize: 15, fontWeight: 700, margin: 0 }}>Global Call Forwarding</h3>
          {fwdConfig.globalForwardTo && (
            <span style={{ marginLeft: 8, background: 'rgba(124,58,237,0.2)', color: '#a78bfa', padding: '2px 10px', borderRadius: 20, fontSize: 11, fontWeight: 600 }}>
              Active → {fmt(fwdConfig.globalForwardTo)}
            </span>
          )}
        </div>

        <p style={{ color: '#f8fafc', fontSize: 13, marginBottom: 14, lineHeight: 1.5 }}>
          Set one forwarding number for <strong>all 4,000 BulkVS numbers at once</strong>.
          When someone calls any BulkVS number, Twilio forwards the call to this number.
          You can also filter by batch label to update only one group.
        </p>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          {/* Forward-to input */}
          <div className="form-group" style={{ flex: 2, minWidth: 200, margin: 0 }}>
            <label style={{ fontSize: 12, color: '#f8fafc' }}>Forward ALL Inbound Calls To</label>
            <input type="tel" className="modal-input" style={{ marginTop: 6 }}
              placeholder="e.g. +12345678900 (Lee's number)"
              value={globalFwdInput} onChange={e => setGlobalFwdInput(e.target.value)} />
          </div>

          {/* Label filter (optional) */}
          {fwdConfig.labels.length > 0 && (
            <div className="form-group" style={{ flex: 1, minWidth: 160, margin: 0 }}>
              <label style={{ fontSize: 12, color: '#f8fafc' }}>Batch / Label (optional)</label>
              <select className="select-input" value={globalFwdLabel}
                onChange={e => setGlobalFwdLabel(e.target.value)}
                style={{ marginTop: 6, width: '100%', fontSize: 13 }}>
                <option value="">All Numbers</option>
                {fwdConfig.labels.map(l => <option key={l} value={l}>{l}</option>)}
              </select>
            </div>
          )}

          {/* Recording toggle */}
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: '#f8fafc', fontSize: 13, paddingBottom: 6 }}>
            <input type="checkbox" checked={globalRecInput} onChange={e => setGlobalRecInput(e.target.checked)} />
            Record calls
          </label>

          {/* Save button */}
          <button className="save-button1"
            style={{ background: 'linear-gradient(135deg,#7c3aed,#4f46e5)', padding: '8px 20px', fontSize: 13, whiteSpace: 'nowrap', paddingBottom: 6 }}
            onClick={handleSetForwardingAll} disabled={fwdSavingAll}>
            <Forward size={14} style={{ marginRight: 6 }} />
            {fwdSavingAll ? 'Saving…' : `Set Forwarding for ${globalFwdLabel || 'All'}`}
          </button>
        </div>

        {/* BYOC webhook URLs */}
        <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid rgba(255,255,255,0.06)' }}>
          <p style={{ color: '#cbd5e1', fontSize: 11, marginBottom: 8 }}>
            <Info size={12} style={{ display: 'inline', marginRight: 4, verticalAlign: 'middle' }} />
            Configure these URLs in your <strong style={{ color: '#f8fafc' }}>Twilio BYOC Trunk → Voice/Messaging Configuration</strong>:
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {[
              { label: 'SMS Webhook (Messaging URL)', url: smsWebhookUrl },
              { label: 'Voice Webhook (Voice URL)', url: voiceWebhookUrl },
            ].map(({ label, url }) => (
              <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ color: '#cbd5e1', fontSize: 11, minWidth: 200 }}>{label}:</span>
                <code style={{ background: 'rgba(0,0,0,0.3)', color: '#c4b5fd', padding: '2px 8px', borderRadius: 5, fontSize: 10, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{url}</code>
                <button onClick={() => copy(url)} style={{ background: 'none', border: 'none', color: '#7c3aed', cursor: 'pointer', padding: 2 }} title="Copy"><Copy size={13} /></button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── Message ── */}
      {message && (
        <div className={`status-message ${message.type}`} style={{ marginBottom: 12 }}>
          {message.type === 'success' ? <Check className="check-icon" /> : <XCircle className="check-icon" />}
          <span className="status-text">{message.text}</span>
          <button onClick={() => setMessage(null)} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}>✕</button>
        </div>
      )}

      {/* ── Toolbar ── */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16, alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '6px 12px', flex: 1, minWidth: 180 }}>
          <Search size={14} color="#64748b" />
          <input style={{ background: 'none', border: 'none', outline: 'none', color: '#1e293b', marginLeft: 8, width: '100%', fontSize: 13 }}
            placeholder="Search by number…" value={search}
            onChange={e => setSearch(e.target.value)} onKeyDown={e => e.key === 'Enter' && fetchNumbers(1)} />
        </div>
        <select className="select-input" value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(1); }} style={{ minWidth: 120, fontSize: 13 }}>
          <option value="all">All Status</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
        <button className="search-button" style={{ padding: '7px 14px', fontSize: 13 }} onClick={() => fetchNumbers(page)}><RefreshCw size={14} /> Refresh</button>
        <button className="save-button1" style={{ padding: '7px 14px', fontSize: 13, background: 'linear-gradient(135deg,#7c3aed,#4f46e5)' }} onClick={() => { setShowImport(true); setMessage(null); }}>
          <Upload size={14} style={{ marginRight: 6 }} /> Import from PDF
        </button>
        <button className="export-button" style={{ fontSize: 13 }} onClick={handleExport}><Download size={14} style={{ marginRight: 6 }} /> Export CSV</button>
        {stats.total > 0 && <button className="export-button" style={{ fontSize: 13, borderColor: '#dc2626', color: '#dc2626' }} onClick={handleDeleteAll}><Trash2 size={14} style={{ marginRight: 6 }} /> Clear All</button>}
      </div>

      {/* ── Bulk action bar ── */}
      {selected.size > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', background: 'rgba(124,58,237,0.1)', border: '1px solid rgba(124,58,237,0.3)', borderRadius: 8, marginBottom: 12 }}>
          <span style={{ color: '#7c3aed', fontSize: 13, fontWeight: 600 }}>{selected.size} selected</span>
          <button className="export-button" style={{ fontSize: 12, padding: '4px 12px' }} onClick={() => handleBulkToggle('active')}><Check size={12} style={{ marginRight: 4 }} /> Activate</button>
          <button className="export-button" style={{ fontSize: 12, padding: '4px 12px' }} onClick={() => handleBulkToggle('inactive')}><X size={12} style={{ marginRight: 4 }} /> Deactivate</button>
          <button style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#64748b', cursor: 'pointer' }} onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}

      {/* ── Table ── */}
      {loading ? (
        <div style={{ textAlign: 'center', padding: 40, color: '#64748b' }}>Loading…</div>
      ) : numbers.length === 0 ? (
        <div className="empty-state" style={{ padding: 60 }}>
          <Phone className="empty-icon" size={36} />
          <p className="empty-message" style={{ marginTop: 12, color: '#1e293b' }}>No BulkVS numbers imported yet.</p>
          <p className="empty-description" style={{ color: '#475569' }}>Click "Import from PDF" and paste your numbers list.</p>
          <button className="save-button1" style={{ marginTop: 16, background: 'linear-gradient(135deg,#7c3aed,#4f46e5)' }} onClick={() => setShowImport(true)}>
            <Plus size={14} style={{ marginRight: 6 }} /> Import Numbers
          </button>
        </div>
      ) : (
        <>
          <table className="numbers-table">
            <thead>
              <tr>
                <th style={{ width: 36 }}><input type="checkbox" checked={selected.size === numbers.length && numbers.length > 0} onChange={toggleSelectAll} /></th>
                <th>#</th>
                <th>Phone Number</th>
                <th>Label / Batch</th>
                <th>Status</th>
                <th>Forward To</th>
                <th>Rec</th>
                <th>Dial Count</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {numbers.map((num, i) => (
                <tr key={num._id} style={{ opacity: num.status === 'inactive' ? 0.5 : 1 }}>
                  <td><input type="checkbox" checked={selected.has(num._id)} onChange={() => toggleSelect(num._id)} /></td>
                  <td style={{ color: '#64748b', fontSize: 12 }}>{(page - 1) * 50 + i + 1}</td>
                  <td style={{ fontFamily: 'monospace', fontWeight: 600, color: '#1e293b', fontSize: 13 }}>{fmt(num.phoneNumber)}</td>
                  <td style={{ color: '#475569', fontSize: 12 }}>{num.label || '—'}</td>
                  <td>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 10px', borderRadius: 12, fontSize: 11, fontWeight: 600,
                      background: num.status === 'active' ? 'rgba(34,197,94,0.15)' : 'rgba(107,114,128,0.2)',
                      color: num.status === 'active' ? '#4ade80' : '#475569' }}>
                      <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor', display: 'inline-block' }} />
                      {num.status}
                    </span>
                  </td>
                  <td style={{ fontSize: 12 }}>
                    {num.forwardTo
                      ? <span style={{ color: '#7c3aed', fontFamily: 'monospace', fontSize: 11 }}>{fmt(num.forwardTo)}</span>
                      : <span style={{ color: '#64748b', fontSize: 11 }}>Not set</span>}
                  </td>
                  <td style={{ textAlign: 'center', fontSize: 12 }}>
                    {num.enableRecording ? <span style={{ color: '#f59e0b' }}>●</span> : <span style={{ color: '#9ca3af' }}>○</span>}
                  </td>
                  <td style={{ textAlign: 'center', color: num.dialCount > 0 ? '#7c3aed' : '#64748b', fontWeight: 600, fontSize: 13 }}>{num.dialCount || 0}</td>
                  <td>
                    <div style={{ display: 'flex', gap: 5 }}>
                      <button className="action-button-small" title="Set Call Forwarding" onClick={() => openForward(num)} style={{ color: '#7c3aed' }}><Forward size={14} /></button>
                      <button className="action-button-small" title={num.status === 'active' ? 'Deactivate' : 'Activate'} onClick={() => handleToggle(num._id)}
                        style={{ color: num.status === 'active' ? '#4ade80' : '#94a3b8' }}>
                        {num.status === 'active' ? <ToggleRight size={16} /> : <ToggleLeft size={16} />}
                      </button>
                      <button className="action-button-small" title="Delete" onClick={() => handleDelete(num._id, num.phoneNumber)} style={{ color: '#dc2626' }}><Trash2 size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {totalPages > 1 && (
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 20, alignItems: 'center' }}>
              <button className="export-button" disabled={page === 1} onClick={() => setPage(p => Math.max(1, p - 1))} style={{ padding: '4px 14px', fontSize: 12 }}>← Prev</button>
              <span style={{ color: '#1e293b', fontSize: 13, fontWeight: 500 }}>Page {page} of {totalPages} ({total.toLocaleString()} numbers)</span>
              <button className="export-button" disabled={page === totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))} style={{ padding: '4px 14px', fontSize: 12 }}>Next →</button>
            </div>
          )}
        </>
      )}

      {/* ── Per-number Forward-To Modal ── */}
      {showForward && fwdNum && (
        <div className="modal-overlay">
          <div className="forward-modal" style={{ maxWidth: 480, width: '95vw' }}>
            <div className="modal-header">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Forward size={18} color="#7c3aed" /> Set Forwarding — {fmt(fwdNum.phoneNumber)}
              </h2>
              <button className="modal-close" onClick={() => setShowForward(false)}><XCircle size={22} /></button>
            </div>
            <div className="modal-content">
              <p style={{ color: '#f8fafc', fontSize: 13, marginBottom: 14 }}>
                Override the global forwarding for <strong style={{ color: '#a78bfa' }}>{fmt(fwdNum.phoneNumber)}</strong> specifically.
                Leave blank to use the global setting.
              </p>
              <div className="form-group">
                <label>Forward To (E.164)</label>
                <input type="tel" className="modal-input"
                  placeholder="e.g. +12345678900  (blank = use global)"
                  value={fwdTo} onChange={e => setFwdTo(e.target.value)} />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: '#f8fafc', fontSize: 13, marginTop: 10 }}>
                <input type="checkbox" checked={fwdRecord} onChange={e => setFwdRecord(e.target.checked)} />
                Enable call recording for this number
              </label>
            </div>
            <div className="modal-footer" style={{ gap: 10 }}>
              <button className="modal-button" onClick={() => setShowForward(false)} style={{ background: 'rgba(255,255,255,0.08)' }}>Cancel</button>
              <button className="modal-button save" onClick={saveForward} disabled={fwdSaving}
                style={{ background: 'linear-gradient(135deg,#7c3aed,#4f46e5)', opacity: fwdSaving ? 0.6 : 1 }}>
                {fwdSaving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Import Modal ── */}
      {showImport && (
        <div className="modal-overlay">
          <div className="forward-modal" style={{ maxWidth: 620, width: '95vw' }}>
            <div className="modal-header">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Upload size={20} color="#7c3aed" /> Import BulkVS Numbers</h2>
              <button className="modal-close" onClick={() => setShowImport(false)}><XCircle size={22} /></button>
            </div>
            <div className="modal-content">
              <p style={{ color: '#f8fafc', fontSize: 13, marginBottom: 14 }}>
                Copy numbers from your PDF and paste below. Accepts: <code style={{ background: 'rgba(255,255,255,0.06)', padding: '1px 5px', borderRadius: 4, fontSize: 11 }}>+1 (202) 217-0022</code>
              </p>
              <div className="form-group">
                <label>Batch Label <span style={{ color: '#cbd5e1', fontWeight: 400 }}>(optional — used to filter forwarding later)</span></label>
                <input type="text" className="modal-input" placeholder="e.g. BulkVS Batch 1 — May 2025"
                  value={importLabel} onChange={e => setImportLabel(e.target.value)} style={{ marginBottom: 10 }} />
              </div>
              <div className="form-group">
                <label>Paste Numbers Here</label>
                <textarea className="modal-input" rows={10} value={pasteText}
                  placeholder={"Paste your full PDF text here...\n\n1. +1 (202)217-0022\n2. +1 (202)217-0044\n..."}
                  onChange={e => setPasteText(e.target.value)}
                  style={{ resize: 'vertical', fontFamily: 'monospace', fontSize: 12, lineHeight: 1.5 }} />
              </div>
              {previewCount > 0 && (
                <div style={{ background: 'rgba(124,58,237,0.08)', border: '1px solid rgba(124,58,237,0.2)', borderRadius: 10, padding: '12px 16px', marginTop: 8 }}>
                  <p style={{ color: '#a78bfa', fontWeight: 600, fontSize: 13, marginBottom: 8 }}>✓ Detected <strong>{previewCount.toLocaleString()}</strong> numbers</p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {preview.map((n, i) => <span key={i} style={{ background: 'rgba(124,58,237,0.15)', color: '#c4b5fd', padding: '2px 10px', borderRadius: 20, fontSize: 11, fontFamily: 'monospace' }}>{n}</span>)}
                    {previewCount > 8 && <span style={{ color: '#cbd5e1', fontSize: 11 }}>+{(previewCount - 8).toLocaleString()} more…</span>}
                  </div>
                </div>
              )}
              {pasteText && previewCount === 0 && (
                <div style={{ background: 'rgba(220,38,38,0.08)', border: '1px solid rgba(220,38,38,0.2)', borderRadius: 10, padding: '10px 14px', marginTop: 8 }}>
                  <p style={{ color: '#f87171', fontSize: 13 }}>No phone numbers detected. Make sure text includes US numbers.</p>
                </div>
              )}
            </div>
            <div className="modal-footer" style={{ gap: 10 }}>
              <button className="modal-button" onClick={() => setShowImport(false)} style={{ background: 'rgba(255,255,255,0.08)' }}>Cancel</button>
              <button className="modal-button save" onClick={handleImport} disabled={importing || previewCount === 0}
                style={{ background: 'linear-gradient(135deg,#7c3aed,#4f46e5)', opacity: importing || previewCount === 0 ? 0.5 : 1 }}>
                {importing ? 'Importing…' : `Import ${previewCount.toLocaleString()} Numbers`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
