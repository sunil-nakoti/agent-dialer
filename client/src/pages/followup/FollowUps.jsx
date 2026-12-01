// client/src/pages/followup/FollowUps.jsx
import { useState, useEffect, useCallback } from 'react';
import { Calendar } from 'lucide-react';
import apiClient from '../../utils/apiClient';
import { toast } from 'react-toastify';
import '@/css/AutoDialer.css';

const STATUS_LABELS = {
  scheduled: 'Scheduled',
  missed:    'Missed',
  success:   'Success',
  failed:    'Failed',
  dnc:       'DNC',
};

const STATUS_CLASS = {
  scheduled: 'status-badge queued',
  missed:    'status-badge failed',
  success:   'status-badge running',
  failed:    'status-badge failed',
  dnc:       'status-badge paused',
};

export default function FollowUps() {
  const [activeTab,   setActiveTab]   = useState('upcoming');
  const [followUps,   setFollowUps]   = useState([]);
  const [missed,      setMissed]      = useState([]);
  const [loading,     setLoading]     = useState(true);
  const [page,        setPage]        = useState(1);
  const [total,       setTotal]       = useState(0);
  const [updateModal, setUpdateModal] = useState(null);
  const [updateForm,  setUpdateForm]  = useState({ status: 'scheduled', notes: '', dontContact: false });
  const [saving,      setSaving]      = useState(false);
  const LIMIT = 20;

  const fetchUpcoming = useCallback(async (p = 1) => {
    setLoading(true);
    try {
      const res = await apiClient.get('/api/followups', {
        params: { status: 'scheduled', page: p, limit: LIMIT },
      });
      setFollowUps(res.data.followUps || []);
      setTotal(res.data.total || 0);
    } catch {
      toast.error('Failed to load follow-ups.');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchMissed = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.get('/api/followups/missed');
      setMissed(res.data.followUps || []);
      setTotal(res.data.total || 0);
    } catch {
      toast.error('Failed to load missed follow-ups.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setPage(1);
    if (activeTab === 'upcoming') fetchUpcoming(1);
    else fetchMissed();
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === 'upcoming') fetchUpcoming(page);
  }, [page]);

  const openUpdate = (fu) => {
    setUpdateModal(fu);
    setUpdateForm({ status: fu.status, notes: fu.notes || '', dontContact: fu.dontContact || false });
  };

  const handleUpdate = async () => {
    if (!updateModal) return;
    setSaving(true);
    try {
      await apiClient.patch(`/api/followups/${updateModal._id}`, updateForm);
      toast.success('Follow-up updated.');
      setUpdateModal(null);
      if (activeTab === 'upcoming') fetchUpcoming(page); else fetchMissed();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Update failed.');
    } finally {
      setSaving(false);
    }
  };

  const list = activeTab === 'upcoming' ? followUps : missed;
  const totalPages = Math.ceil(total / LIMIT);

  return (
    <div className="auto-dialer-container">

      {/* Update Modal */}
      {updateModal && (
        <div className="modal-overlay">
          <div className="modal-box">
            <div className="modal-header">
              <h3>Update Follow-up</h3>
              <button className="modal-close" onClick={() => setUpdateModal(null)}>✕</button>
            </div>
            <p className="subtitle" style={{ marginBottom: 20 }}>
              {updateModal.phoneNumber}
              {updateModal.contactId?.firstName ? ` — ${updateModal.contactId.firstName} ${updateModal.contactId.lastName || ''}` : ''}
            </p>

            <div className="form-group">
              <label>Status</label>
              <div className="select-wrapper">
                <select
                  value={updateForm.status}
                  onChange={e => setUpdateForm(f => ({ ...f, status: e.target.value }))}
                >
                  <option value="scheduled">Scheduled</option>
                  <option value="success">Success</option>
                  <option value="failed">Failed</option>
                  <option value="dnc">DNC</option>
                </select>
              </div>
            </div>

            <div className="form-group">
              <label>Notes</label>
              <textarea
                value={updateForm.notes}
                onChange={e => setUpdateForm(f => ({ ...f, notes: e.target.value }))}
                rows={3}
                placeholder="Add call notes…"
                className="form-control"
              />
            </div>

            {updateForm.status === 'failed' && (
              <div className="form-group">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={updateForm.dontContact}
                    onChange={e => setUpdateForm(f => ({ ...f, dontContact: e.target.checked }))}
                  />
                  Add to DNC list (do not contact this number again)
                </label>
              </div>
            )}

            <div className="modal-actions">
              <button className="action-btn delete" onClick={() => setUpdateModal(null)}>Cancel</button>
              <button className="action-btn next" onClick={handleUpdate} disabled={saving}>
                {saving ? 'Saving…' : '💾 Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="page-header">
        <h1><Calendar size={20} style={{ marginRight: 8, verticalAlign: 'middle' }} />Follow-ups</h1>
        <p className="subtitle">
          Track scheduled callbacks. Overdue follow-ups are automatically marked as Missed every 5 minutes.
        </p>
      </div>

      {/* Tab Switcher */}
      <div className="dialer-tabs">
        <button
          className={`dialer-tab${activeTab === 'upcoming' ? ' active' : ''}`}
          onClick={() => setActiveTab('upcoming')}
        >
          🗓 Upcoming ({activeTab === 'upcoming' ? total : followUps.length})
        </button>
        <button
          className={`dialer-tab${activeTab === 'missed' ? ' active' : ''}`}
          onClick={() => setActiveTab('missed')}
        >
          ⚠️ Missed ({activeTab === 'missed' ? total : missed.length})
        </button>
      </div>

      {/* Table */}
      <div className="table-section">
        <div className="table-section-header">
          <h3>{activeTab === 'upcoming' ? 'Upcoming Follow-ups' : 'Missed Follow-ups'}</h3>
          <span className="table-section-count">{total} total</span>
        </div>
        <div className="table-container">
          {loading ? (
            <div className="table-empty">Loading…</div>
          ) : list.length === 0 ? (
            <div className="table-empty">
              {activeTab === 'upcoming'
                ? 'No upcoming follow-ups scheduled.'
                : 'No missed follow-ups. ✨'}
            </div>
          ) : (
            <table className="campaigns-table">
              <thead>
                <tr>
                  <th>Phone Number</th>
                  <th>Contact</th>
                  <th>Agent</th>
                  <th>Scheduled At</th>
                  <th>Status</th>
                  <th>Notes</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {list.map(fu => (
                  <tr key={fu._id}>
                    <td><strong>{fu.phoneNumber}</strong></td>
                    <td>
                      {fu.contactId
                        ? `${fu.contactId.firstName || ''} ${fu.contactId.lastName || ''}`.trim() || '—'
                        : '—'}
                    </td>
                    <td>
                      {fu.agentId
                        ? `${fu.agentId.firstName || ''} ${fu.agentId.lastName || ''}`.trim() || '—'
                        : '—'}
                    </td>
                    <td>{new Date(fu.scheduledAt).toLocaleString()}</td>
                    <td>
                      <span className={STATUS_CLASS[fu.status] || 'status-badge pending'}>
                        {STATUS_LABELS[fu.status] || fu.status}
                      </span>
                    </td>
                    <td>
                      <span style={{ color: 'var(--light-text-color)', fontStyle: fu.notes ? 'italic' : 'normal' }}>
                        {fu.notes || '—'}
                      </span>
                    </td>
                    <td>
                      <div className="action-buttons">
                        <button className="action-btn next" onClick={() => openUpdate(fu)}>
                          Update
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination (upcoming tab only) */}
        {activeTab === 'upcoming' && totalPages > 1 && (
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
    </div>
  );
}
