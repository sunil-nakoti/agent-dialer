// client/src/pages/dialer/ManualDialer.jsx
import { useState, useEffect, useCallback, useMemo } from 'react';
import { Phone, Wifi, WifiOff, RefreshCw, Filter, Search } from 'lucide-react';
import apiClient from '../../utils/apiClient';
import { toast } from 'react-toastify';
import '@/css/AutoDialer.css';

export default function ManualDialer() {
  const [callerIds, setCallerIds]         = useState([]);
  const [toNumber, setToNumber]           = useState('');
  const [callerId, setCallerId]           = useState('');
  const [loading, setLoading]             = useState(false);
  const [result, setResult]               = useState(null);
  const [loadingNums, setLoadingNums]     = useState(true);
  const [callLogs, setCallLogs]           = useState([]);
  const [logsLoading, setLogsLoading]     = useState(true);
  const [page, setPage]                   = useState(1);
  const [totalLogs, setTotalLogs]         = useState(0);

  // ── Provider Filter state for Caller ID selection ───────────────────────────
  const [providerFilter, setProviderFilter] = useState('all'); // 'all' | 'twilio' | 'telnyx' | 'bulkvs'
  const [searchNumber, setSearchNumber]     = useState('');

  // ── Provider connection status ──────────────────────────────────────────────
  const [providerStatus, setProviderStatus] = useState(null);
  const [checkingConn, setCheckingConn]     = useState(false);

  const LIMIT = 20;

  // ── Check provider connection ───────────────────────────────────────────────
  const checkConnection = useCallback(async () => {
    setCheckingConn(true);
    setProviderStatus(null);
    try {
      const settingsRes = await apiClient.get('/api/settings');
      const s = settingsRes.data;
      const provider = s.provider || 'twilio';

      if (provider === 'telnyx') {
        if (!s.telnyxApiKey || !s.telnyxConnectionId) {
          setProviderStatus({ ok: false, provider: 'telnyx', message: 'Telnyx API Key or Connection ID not configured. Go to Settings → Telnyx to add them.' });
          return;
        }
        const verifyRes = await apiClient.post('/api/settings/verify', {
          provider: 'telnyx',
          telnyxApiKey: s.telnyxApiKey,
        }).catch(e => ({ data: { success: false, message: e.response?.data?.message || 'Telnyx verification failed.' } }));
        const v = verifyRes.data;
        setProviderStatus({ ok: !!v.success, provider: 'telnyx', message: v.success ? '✅ Telnyx connected — ready to dial' : `❌ ${v.message}` });
      } else {
        // Twilio
        if (!s.accountSID || s.accountSID.startsWith('placeholder')) {
          setProviderStatus({ ok: false, provider: 'twilio', message: 'Twilio credentials not configured. Go to Settings → Twilio to add Account SID & Auth Token.' });
          return;
        }
        const verifyRes = await apiClient.post('/api/settings/verify', {
          provider: 'twilio',
          accountSID: s.accountSID,
          authToken:  s.authToken,
        }).catch(e => ({ data: { success: false, message: e.response?.data?.message || 'Twilio verification failed.' } }));
        const v = verifyRes.data;
        setProviderStatus({ ok: !!v.success, provider: 'twilio', message: v.success ? '✅ Twilio connected — ready to dial' : `❌ ${v.message}` });
      }
    } catch (err) {
      setProviderStatus({ ok: false, provider: '?', message: `Connection check failed: ${err.response?.data?.message || err.message}` });
    } finally {
      setCheckingConn(false);
    }
  }, []);

  // Auto-check on mount
  useEffect(() => { checkConnection(); }, [checkConnection]);

  // ── Load caller IDs (Twilio + BulkVS + Telnyx) ─────────────────────────────
  const fetchNumbers = useCallback(async () => {
    setLoadingNums(true);
    try {
      const [twilioRes, bulkvsRes, telnyxRes] = await Promise.all([
        // Support both /purchased and /numbers endpoints
        apiClient.get('/api/twilio/purchased').catch(() => apiClient.get('/api/twilio/numbers')).catch(() => ({ data: { numbers: [] } })),
        // Fetch up to 5000 BulkVS numbers so high volume isn't capped at 50
        apiClient.get('/api/bulkvs-numbers', { params: { limit: 5000, status: 'active' } }).catch(() => ({ data: { numbers: [] } })),
        apiClient.get('/api/telnyx-numbers').catch(() => ({ data: { numbers: [] } })),
      ]);

      const twilioNums = (twilioRes.data.numbers || []).map(n => ({
        number:   n.phoneNumber,
        label:    `${n.phoneNumber}${n.friendlyName ? ' · ' + n.friendlyName : ''}`,
        provider: 'twilio',
      }));

      const bulkvsNums = (bulkvsRes.data.numbers || []).map(n => ({
        number:   n.phoneNumber,
        label:    `${n.phoneNumber}${n.label ? ' · ' + n.label : ''}`,
        provider: 'bulkvs',
      }));

      const telnyxNums = (telnyxRes.data.numbers || []).map(n => ({
        number:   n.phoneNumber,
        label:    `${n.phoneNumber}${n.friendlyName ? ' · ' + n.friendlyName : ''}`,
        provider: 'telnyx',
      }));

      const all = [...twilioNums, ...telnyxNums, ...bulkvsNums];
      setCallerIds(all);

      if (all.length > 0 && !callerId) {
        setCallerId(all[0].number);
      }
    } catch {
      toast.error('Failed to load caller IDs.');
    } finally {
      setLoadingNums(false);
    }
  }, [callerId]);

  useEffect(() => {
    fetchNumbers();
  }, [fetchNumbers]);

  // ── Filter caller IDs by Provider and Search Keyword ───────────────────────
  const twilioCount = useMemo(() => callerIds.filter(c => c.provider === 'twilio').length, [callerIds]);
  const telnyxCount = useMemo(() => callerIds.filter(c => c.provider === 'telnyx').length, [callerIds]);
  const bulkvsCount = useMemo(() => callerIds.filter(c => c.provider === 'bulkvs').length, [callerIds]);
  const totalCount  = callerIds.length;

  const filteredCallerIds = useMemo(() => {
    return callerIds.filter(c => {
      if (providerFilter !== 'all' && c.provider !== providerFilter) return false;
      if (searchNumber.trim()) {
        const q = searchNumber.toLowerCase().replace(/[\s()-]/g, '');
        const num = (c.number || '').toLowerCase().replace(/[\s()-]/g, '');
        const lbl = (c.label || '').toLowerCase();
        return num.includes(q) || lbl.includes(q);
      }
      return true;
    });
  }, [callerIds, providerFilter, searchNumber]);

  // Auto-select valid caller ID when filter changes
  useEffect(() => {
    if (filteredCallerIds.length > 0) {
      const isCurrentInList = filteredCallerIds.some(c => c.number === callerId);
      if (!isCurrentInList) {
        setCallerId(filteredCallerIds[0].number);
      }
    } else {
      setCallerId('');
    }
  }, [filteredCallerIds, callerId]);

  // ── Load manual call logs ───────────────────────────────────────────────────
  const fetchLogs = async (p = 1) => {
    setLogsLoading(true);
    try {
      const res = await apiClient.get('/api/dialer/call-logs', {
        params: { callType: 'manual', page: p, limit: LIMIT },
      });
      setCallLogs(res.data.logs || []);
      setTotalLogs(res.data.total || 0);
    } catch {
      // silent
    } finally {
      setLogsLoading(false);
    }
  };

  useEffect(() => { fetchLogs(page); }, [page]);

  // ── Place call ──────────────────────────────────────────────────────────────
  const handleCall = async (e) => {
    e.preventDefault();
    if (!callerId) {
      toast.error('Please select a Caller ID.');
      return;
    }
    setResult(null);
    setLoading(true);

    // Identify provider of the chosen callerId
    const chosenNumber = callerIds.find(c => c.number === callerId);
    const provider = chosenNumber?.provider || undefined;

    try {
      const res = await apiClient.post('/api/dialer/manual-call', {
        toNumber: toNumber.trim(),
        callerId,
        provider,
      });
      setResult(res.data);
      toast.success('📞 Call initiated!');
      setToNumber('');
      fetchLogs(1);
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to place call.';
      toast.error(msg);
      if (msg.toLowerCase().includes('credentials') || msg.toLowerCase().includes('configured')) {
        setProviderStatus(prev => prev ? { ...prev, ok: false, message: `❌ ${msg}` } : null);
      }
    } finally {
      setLoading(false);
    }
  };

  const totalPages = Math.ceil(totalLogs / LIMIT);

  const statusClass = (s) => {
    if (s === 'completed')                       return 'status-badge running';
    if (['failed','no-answer','busy'].includes(s)) return 'status-badge failed';
    if (['answered','in-progress'].includes(s))  return 'status-badge queued';
    return 'status-badge pending';
  };

  const connBannerClass = providerStatus === null
    ? 'conn-banner checking'
    : providerStatus.ok
      ? 'conn-banner connected'
      : 'conn-banner disconnected';

  return (
    <div className="auto-dialer-container">

      {/* Header */}
      <div className="page-header">
        <h1><Phone size={20} style={{ marginRight: 8, verticalAlign: 'middle' }} />Manual Dialer</h1>
        <p className="subtitle">Place ad-hoc calls using your Twilio, Telnyx, or BulkVS numbers with automatic call logging.</p>
      </div>

      {/* ── Provider Connection Status Banner ─────────────────────────────── */}
      <div className={connBannerClass} style={{
        display: 'flex', alignItems: 'center', gap: 12,
        padding: '12px 20px', borderRadius: 10, marginBottom: 20,
        border: '1px solid',
        borderColor: providerStatus === null ? 'var(--border-color)'
          : providerStatus.ok ? '#22c55e'
          : '#ef4444',
        background: providerStatus === null ? 'var(--panel-bg)'
          : providerStatus.ok ? 'rgba(34,197,94,0.06)'
          : 'rgba(239,68,68,0.06)',
        fontSize: 14,
      }}>
        {checkingConn ? (
          <RefreshCw size={18} style={{ color: 'var(--light-text-color)', animation: 'spin 1s linear infinite' }} />
        ) : providerStatus?.ok ? (
          <Wifi size={18} style={{ color: '#22c55e' }} />
        ) : (
          <WifiOff size={18} style={{ color: '#ef4444' }} />
        )}

        <span style={{
          flex: 1,
          color: providerStatus === null ? 'var(--light-text-color)'
            : providerStatus.ok ? '#15803d'
            : '#dc2626',
          fontWeight: 500,
        }}>
          {checkingConn
            ? 'Checking provider connection…'
            : providerStatus === null
              ? 'Connection status unknown'
              : providerStatus.message}
        </span>

        {providerStatus && !checkingConn && (
          <span style={{
            padding: '2px 10px', borderRadius: 100, fontSize: 11, fontWeight: 700,
            textTransform: 'uppercase', letterSpacing: 0.5,
            background: providerStatus.provider === 'telnyx' ? 'rgba(139,92,246,0.15)' : 'rgba(220,38,38,0.1)',
            color: providerStatus.provider === 'telnyx' ? '#7c3aed' : '#dc2626',
          }}>
            {providerStatus.provider}
          </span>
        )}

        <button
          onClick={checkConnection}
          disabled={checkingConn}
          style={{
            background: 'none', border: '1px solid var(--border-color)', borderRadius: 8,
            padding: '5px 12px', cursor: 'pointer', fontSize: 12, fontWeight: 600,
            color: 'var(--light-text-color)', display: 'flex', alignItems: 'center', gap: 5,
            opacity: checkingConn ? 0.5 : 1,
          }}
        >
          <RefreshCw size={12} />
          Re-check
        </button>

        {providerStatus && !providerStatus.ok && (
          <a
            href="/settings"
            style={{
              padding: '5px 12px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              background: 'var(--primary-color)', color: '#fff', textDecoration: 'none',
            }}
          >
            ⚙️ Go to Settings
          </a>
        )}
      </div>

      {/* Main content */}
      <div className="main-content" style={{ gridTemplateColumns: '430px 1fr' }}>

        {/* Left — Dial form */}
        <div className="left-panel">
          <div className="panel-content">
            <h2>Place a Call</h2>

            <form onSubmit={handleCall}>
              <div className="form-group">
                <label htmlFor="manual-to-number">Destination Number</label>
                <input
                  id="manual-to-number"
                  type="tel"
                  value={toNumber}
                  onChange={e => setToNumber(e.target.value)}
                  placeholder="+12025551234 or 2025551234"
                  required
                  className="form-control"
                />
              </div>

              {/* ── Caller ID Selection with Provider Filter ──────────────── */}
              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <label style={{ margin: 0 }}>Caller ID (Outbound Number)</label>
                  <button
                    type="button"
                    onClick={fetchNumbers}
                    disabled={loadingNums}
                    style={{
                      background: 'none', border: 'none', color: '#6366f1', cursor: 'pointer',
                      fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4
                    }}
                    title="Refresh numbers from all providers"
                  >
                    <RefreshCw size={12} style={{ animation: loadingNums ? 'spin 1s linear infinite' : 'none' }} />
                    Sync Numbers
                  </button>
                </div>

                {/* Provider Filter Tabs */}
                <div style={{
                  display: 'flex', gap: 4, marginBottom: 8, background: '#f1f5f9',
                  padding: '4px', borderRadius: '10px'
                }}>
                  <button
                    type="button"
                    onClick={() => setProviderFilter('all')}
                    style={{
                      flex: 1, padding: '6px 2px', fontSize: 11.5, fontWeight: 700, borderRadius: '7px',
                      border: 'none', cursor: 'pointer', transition: 'all 0.15s',
                      background: providerFilter === 'all' ? '#ffffff' : 'transparent',
                      color: providerFilter === 'all' ? '#0f172a' : '#64748b',
                      boxShadow: providerFilter === 'all' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                    }}
                  >
                    All ({totalCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setProviderFilter('twilio')}
                    style={{
                      flex: 1, padding: '6px 2px', fontSize: 11.5, fontWeight: 700, borderRadius: '7px',
                      border: 'none', cursor: 'pointer', transition: 'all 0.15s',
                      background: providerFilter === 'twilio' ? '#ffffff' : 'transparent',
                      color: providerFilter === 'twilio' ? '#e11d48' : '#64748b',
                      boxShadow: providerFilter === 'twilio' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                    }}
                  >
                    Twilio ({twilioCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setProviderFilter('telnyx')}
                    style={{
                      flex: 1, padding: '6px 2px', fontSize: 11.5, fontWeight: 700, borderRadius: '7px',
                      border: 'none', cursor: 'pointer', transition: 'all 0.15s',
                      background: providerFilter === 'telnyx' ? '#ffffff' : 'transparent',
                      color: providerFilter === 'telnyx' ? '#7c3aed' : '#64748b',
                      boxShadow: providerFilter === 'telnyx' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                    }}
                  >
                    Telnyx ({telnyxCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setProviderFilter('bulkvs')}
                    style={{
                      flex: 1, padding: '6px 2px', fontSize: 11.5, fontWeight: 700, borderRadius: '7px',
                      border: 'none', cursor: 'pointer', transition: 'all 0.15s',
                      background: providerFilter === 'bulkvs' ? '#ffffff' : 'transparent',
                      color: providerFilter === 'bulkvs' ? '#2563eb' : '#64748b',
                      boxShadow: providerFilter === 'bulkvs' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                    }}
                  >
                    BulkVS ({bulkvsCount})
                  </button>
                </div>

                {/* Quick Search inside numbers if more than 5 */}
                {callerIds.length > 5 && (
                  <div style={{ marginBottom: 8, position: 'relative' }}>
                    <Search size={13} style={{ position: 'absolute', left: 10, top: 9, color: '#94a3b8' }} />
                    <input
                      type="text"
                      placeholder="Search number or label…"
                      value={searchNumber}
                      onChange={e => setSearchNumber(e.target.value)}
                      style={{
                        width: '100%', padding: '6px 10px 6px 28px', fontSize: 12, borderRadius: 6,
                        border: '1px solid #cbd5e1', background: '#ffffff', color: '#1e293b', boxSizing: 'border-box'
                      }}
                    />
                  </div>
                )}

                {/* Dropdown or Empty Warning */}
                {loadingNums ? (
                  <p className="subtitle">Loading numbers from Twilio, Telnyx, BulkVS…</p>
                ) : filteredCallerIds.length === 0 ? (
                  <div style={{
                    padding: '12px 14px', borderRadius: 8, background: '#fff1f2',
                    border: '1px solid #fecdd3', color: '#be123c', fontSize: 12.5, lineHeight: 1.5
                  }}>
                    No {providerFilter === 'all' ? '' : providerFilter.toUpperCase() + ' '}numbers found.
                    {providerFilter === 'twilio' && ' Make sure Twilio credentials are saved in Settings.'}
                    {providerFilter === 'telnyx' && ' Make sure Telnyx API Key is saved in Settings.'}
                    {providerFilter === 'bulkvs' && ' Import BulkVS numbers in Settings → BulkVS.'}
                  </div>
                ) : (
                  <div className="select-wrapper">
                    <select
                      id="manual-caller-id"
                      value={callerId}
                      onChange={e => setCallerId(e.target.value)}
                    >
                      {filteredCallerIds.map(c => (
                        <option key={`${c.provider}_${c.number}`} value={c.number}>
                          {c.label} [{c.provider.toUpperCase()}]
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Inline success result */}
              {result && (
                <div className="alert-success">
                  ✅ Call initiated — SID: <strong>{result.callSid}</strong>
                </div>
              )}

              {/* Connection warning inline */}
              {providerStatus && !providerStatus.ok && (
                <div style={{
                  padding: '10px 14px', borderRadius: 8, marginBottom: 12,
                  background: 'rgba(239,68,68,0.07)', border: '1px solid rgba(239,68,68,0.25)',
                  fontSize: 13, color: '#dc2626',
                }}>
                  ⚠️ Provider not connected — calls may fail. Check connection above.
                </div>
              )}

              <button
                id="btn-manual-call"
                type="submit"
                className="start-campaign-btn"
                disabled={loading || filteredCallerIds.length === 0 || !toNumber.trim() || !callerId}
                style={{ width: '100%' }}
              >
                {loading
                  ? <><span className="spinner" />Placing call…</>
                  : '📞 Call Now'}
              </button>
            </form>

            <div className="compliance-section" style={{ marginTop: 20 }}>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--light-text-color)' }}>
                🔒 DNC check is automatic — numbers on the DNC list will be blocked.
              </p>
            </div>
          </div>
        </div>

        {/* Right — quick stats */}
        <div className="right-panel">
          <div className="panel-content">
            <h2>Today's Manual Calls</h2>
            <div className="stat-grid">
              <div className="stat-box light-blue">
                <div className="stat-title">Total Calls</div>
                <div className="stat-number">{totalLogs}</div>
              </div>
              <div className="stat-box light-green">
                <div className="stat-title">Completed</div>
                <div className="stat-number">{callLogs.filter(l => l.status === 'completed').length}</div>
              </div>
              <div className="stat-box light-orange">
                <div className="stat-title">No Answer</div>
                <div className="stat-number">{callLogs.filter(l => l.status === 'no-answer').length}</div>
              </div>
              <div className="stat-box light-purple">
                <div className="stat-title">Failed</div>
                <div className="stat-number">{callLogs.filter(l => l.status === 'failed').length}</div>
              </div>
            </div>

            {/* Connection detail card */}
            <div style={{
              marginTop: 20, padding: '16px 18px', borderRadius: 10,
              border: '1px solid var(--border-color)', background: 'var(--panel-bg)',
            }}>
              <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.8, color: 'var(--light-text-color)', marginBottom: 12 }}>
                Provider Inventory
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 13, color: 'var(--light-text-color)' }}>Twilio Numbers</span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: twilioCount > 0 ? '#e11d48' : '#94a3b8' }}>
                    {twilioCount} available
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 13, color: 'var(--light-text-color)' }}>Telnyx Numbers</span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: telnyxCount > 0 ? '#7c3aed' : '#94a3b8' }}>
                    {telnyxCount} available
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 13, color: 'var(--light-text-color)' }}>BulkVS Numbers</span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: bulkvsCount > 0 ? '#2563eb' : '#94a3b8' }}>
                    {bulkvsCount} available
                  </span>
                </div>
                <div style={{ height: 1, background: 'var(--border-color)', margin: '4px 0' }} />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-color)' }}>Total Caller IDs</span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: '#16a34a' }}>
                    {totalCount} total
                  </span>
                </div>
              </div>

              <button
                onClick={fetchNumbers}
                disabled={loadingNums}
                style={{
                  marginTop: 14, width: '100%', padding: '8px 0', borderRadius: 8,
                  border: '1px solid var(--border-color)', background: 'transparent',
                  cursor: 'pointer', fontSize: 13, fontWeight: 600, color: 'var(--text-color)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                  opacity: loadingNums ? 0.5 : 1,
                }}
              >
                <RefreshCw size={13} style={{ animation: loadingNums ? 'spin 1s linear infinite' : 'none' }} />
                {loadingNums ? 'Syncing numbers…' : 'Sync All Numbers'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Logs Table */}
      <div className="table-section">
        <div className="table-section-header">
          <h3>Manual Call Logs</h3>
          <span className="table-section-count">{totalLogs} total</span>
        </div>
        <div className="table-container">
          {logsLoading ? (
            <div className="table-empty">Loading logs…</div>
          ) : callLogs.length === 0 ? (
            <div className="table-empty">No manual calls yet. Place your first call above.</div>
          ) : (
            <table className="campaigns-table">
              <thead>
                <tr>
                  <th>To Number</th>
                  <th>Caller ID</th>
                  <th>Status</th>
                  <th>Duration</th>
                  <th>Date &amp; Time</th>
                </tr>
              </thead>
              <tbody>
                {callLogs.map(log => (
                  <tr key={log._id}>
                    <td><strong>{log.phoneNumber || log.to}</strong></td>
                    <td>{log.from}</td>
                    <td><span className={statusClass(log.status)}>{log.status}</span></td>
                    <td>{log.callDuration ? `${log.callDuration}s` : '—'}</td>
                    <td>{new Date(log.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="table-pagination">
            <button
              className="action-btn report"
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page === 1}
            >
              ← Prev
            </button>
            <span className="pagination-info">Page {page} of {totalPages}</span>
            <button
              className="action-btn next"
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              disabled={page === totalPages}
            >
              Next →
            </button>
          </div>
        )}
      </div>

      {/* Spin animation */}
      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
