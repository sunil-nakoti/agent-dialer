import React, { useState, useEffect, useCallback } from 'react';
// [Hydrogen 4] Original: const API = import.meta.env.VITE_BACKEND_URL || 'https://byocdialer.nksny.com';
const API = import.meta.env.VITE_BACKEND_URL || '';
const ah = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` });

const STATUS_FILTERS = ['all', 'new', 'contacted', 'converted', 'closed'];
const STATUS_NEXT = { new: 'contacted', contacted: 'converted', converted: 'closed', closed: 'new' };
const STATUS_ACTION = { new: '📞 Mark Contacted', contacted: '✅ Mark Converted', converted: '🔒 Close', closed: '↩ Reopen' };

export default function SAEnquiries({ showAlert, onCountChange }) {
  const [data, setData] = useState([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({});
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const LIMIT = 15;

  const load = useCallback(async (pg = 1, f = filter) => {
    setLoading(true);
    try {
      const q = f !== 'all' ? `&status=${f}` : '';
      const r = await fetch(`${API}/api/super-admin/enquiries?page=${pg}&limit=${LIMIT}${q}`, { headers: ah() });
      const d = await r.json();
      setData(d.enquiries || []);
      setTotal(d.total || 0);
      setCounts(d.statusCounts || {});
      if (onCountChange) onCountChange(d.statusCounts?.new || 0);
    } catch { /* network */ }
    finally { setLoading(false); }
  }, [filter, onCountChange]);

  useEffect(() => { load(page, filter); }, [load, page, filter]);

  const changeFilter = (f) => { setFilter(f); setPage(1); load(1, f); };

  const updateStatus = async (id, status) => {
    try {
      const r = await fetch(`${API}/api/super-admin/enquiries/${id}`, {
        method: 'PATCH', headers: ah(), body: JSON.stringify({ status }),
      });
      if (r.ok) { showAlert('success', `Status updated to "${status}"`); load(page, filter); }
    } catch { showAlert('error', 'Network error.'); }
  };

  const del = async (id) => {
    if (!confirm('Delete this enquiry?')) return;
    try {
      const r = await fetch(`${API}/api/super-admin/enquiries/${id}`, { method: 'DELETE', headers: ah() });
      if (r.ok) { showAlert('success', 'Enquiry deleted.'); load(page, filter); }
    } catch { showAlert('error', 'Network error.'); }
  };

  const totalPages = Math.ceil(total / LIMIT);

  return (
    <div>
      <div className="sa-metrics" style={{ marginBottom: 24 }}>
        {['new', 'contacted', 'converted', 'closed'].map(s => (
          <div key={s} className="sa-metric-card" style={{ cursor: 'pointer' }} onClick={() => changeFilter(s)}>
            <div className="sa-metric-icon" style={{ background: s === 'new' ? 'rgba(108,99,255,0.15)' : s === 'contacted' ? 'rgba(255,165,2,0.15)' : s === 'converted' ? 'rgba(46,213,115,0.15)' : 'rgba(100,116,139,0.15)' }}>
              {s === 'new' ? '🆕' : s === 'contacted' ? '📞' : s === 'converted' ? '✅' : '🔒'}
            </div>
            <div>
              <div className="sa-metric-label">{s.charAt(0).toUpperCase() + s.slice(1)}</div>
              <div className="sa-metric-value">{counts[s] || 0}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="sa-section">
        <div className="sa-section-header">
          <span className="sa-section-title">📬 Enquiries</span>
          <span className="sa-section-count">{total} total</span>
        </div>

        <div className="sa-enq-filters">
          {STATUS_FILTERS.map(f => (
            <button key={f} className={`sa-enq-filter${filter === f ? ' active' : ''}`} onClick={() => changeFilter(f)}>
              {f === 'all' ? 'All' : f.charAt(0).toUpperCase() + f.slice(1)}
              {f !== 'all' && counts[f] ? ` (${counts[f]})` : ''}
            </button>
          ))}
        </div>

        {loading ? <div className="sa-loading-dots"><span /><span /><span /></div> : data.length === 0 ? (
          <div className="sa-empty">No enquiries {filter !== 'all' ? `with status "${filter}"` : 'yet'}.</div>
        ) : (
          <>
            <div className="sa-table-wrap">
              <table className="sa-table">
                <thead>
                  <tr><th>Name</th><th>Email</th><th>Phone</th><th>Company</th><th>Message</th><th>Date</th><th>Status</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  {data.map(enq => (
                    <tr key={enq._id}>
                      <td style={{ fontWeight: 600, color: 'var(--sa-text)' }}>{enq.name}</td>
                      <td style={{ fontSize: 12 }}><a href={`mailto:${enq.email}`} style={{ color: 'var(--sa-accent)', textDecoration: 'none' }}>{enq.email}</a></td>
                      <td style={{ fontSize: 12, color: 'var(--sa-muted)' }}>{enq.phone || '—'}</td>
                      <td style={{ fontSize: 12, color: 'var(--sa-muted)' }}>{enq.company || '—'}</td>
                      <td style={{ fontSize: 12, color: 'var(--sa-muted)', maxWidth: 200 }}>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={enq.message}>{enq.message || '—'}</div>
                      </td>
                      <td style={{ fontSize: 12, color: 'var(--sa-muted)' }}>{new Date(enq.createdAt).toLocaleDateString()}</td>
                      <td><span className={`enq-badge ${enq.status}`}>{enq.status}</span></td>
                      <td>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button className="sa-btn sa-btn-ghost" style={{ padding: '4px 8px', fontSize: 11 }} onClick={() => updateStatus(enq._id, STATUS_NEXT[enq.status])}>
                            {STATUS_ACTION[enq.status]}
                          </button>
                          <button className="sa-btn sa-btn-danger" style={{ padding: '4px 8px', fontSize: 11 }} onClick={() => del(enq._id)}>🗑</button>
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
    </div>
  );
}
