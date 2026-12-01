// client/src/pages/pre-built/products/TelnyxNumbers.jsx
import { useState, useEffect } from 'react';
import { RefreshCw, Plus, Trash2, Zap } from 'lucide-react';
import apiClient from '../../../utils/apiClient';
import { toast } from 'react-toastify';
import '@/css/AutoDialer.css';

export default function TelnyxNumbers() {
  const [numbers,    setNumbers]    = useState([]);
  const [loading,    setLoading]    = useState(true);
  const [syncing,    setSyncing]    = useState(false);
  const [showAdd,    setShowAdd]    = useState(false);
  const [addForm,    setAddForm]    = useState({ phoneNumber: '', friendlyName: '', connectionId: '' });
  const [adding,     setAdding]     = useState(false);
  const [search,     setSearch]     = useState('');

  const fetchNumbers = async () => {
    setLoading(true);
    try {
      const res = await apiClient.get('/api/telnyx-numbers');
      setNumbers(res.data.numbers || []);
    } catch { toast.error('Failed to load Telnyx numbers.'); }
    finally   { setLoading(false); }
  };

  useEffect(() => { fetchNumbers(); }, []);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await apiClient.post('/api/telnyx-numbers/sync');
      toast.success(res.data.message);
      fetchNumbers();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Sync failed. Check your Telnyx API key in Settings.');
    } finally {
      setSyncing(false);
    }
  };

  const handleAdd = async (e) => {
    e.preventDefault();
    setAdding(true);
    try {
      await apiClient.post('/api/telnyx-numbers', addForm);
      toast.success('Number added.');
      setAddForm({ phoneNumber: '', friendlyName: '', connectionId: '' });
      setShowAdd(false);
      fetchNumbers();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to add number.');
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (id, phone) => {
    if (!window.confirm(`Remove ${phone}?`)) return;
    try {
      await apiClient.delete(`/api/telnyx-numbers/${id}`);
      toast.success('Removed.');
      setNumbers(prev => prev.filter(n => n._id !== id));
    } catch { toast.error('Delete failed.'); }
  };

  const filtered = numbers.filter(n =>
    !search || n.phoneNumber.includes(search) || (n.friendlyName || '').toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="auto-dialer-container">
      {/* Header */}
      <div className="page-header">
        <h1><Zap size={20} style={{ marginRight: 8, verticalAlign: 'middle' }} />Telnyx Numbers</h1>
        <p className="subtitle">Manage your Telnyx caller IDs. These numbers appear in the Campaign and Manual Dialer caller ID pickers.</p>
      </div>

      {/* Actions bar */}
      <div style={{ display: 'flex', gap: 10, marginBottom: 20, flexWrap: 'wrap', alignItems: 'center' }}>
        <button className="action-btn next" onClick={() => setShowAdd(s => !s)}>
          <Plus size={14} style={{ marginRight: 4 }} /> Add Number
        </button>
        <button className="action-btn rerun" onClick={handleSync} disabled={syncing}>
          <RefreshCw size={14} style={{ marginRight: 4, animation: syncing ? 'spin 1s linear infinite' : 'none' }} />
          {syncing ? 'Syncing…' : 'Sync from Telnyx'}
        </button>
        <input
          type="text"
          className="form-control"
          placeholder="Search numbers…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={{ maxWidth: 240, marginLeft: 'auto' }}
        />
      </div>

      {/* Add form */}
      {showAdd && (
        <div className="volume-panel" style={{ marginBottom: 20 }}>
          <div className="volume-panel-header">
            <div>
              <h3>Add Telnyx Number</h3>
              <small>Enter a number you own in Telnyx in E.164 format (e.g. +12025551234)</small>
            </div>
          </div>
          <form onSubmit={handleAdd} style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div className="form-group" style={{ flex: '1 1 180px', minWidth: 160 }}>
              <label>Phone Number *</label>
              <input
                type="tel"
                className="form-control"
                placeholder="+12025551234"
                value={addForm.phoneNumber}
                onChange={e => setAddForm(f => ({ ...f, phoneNumber: e.target.value }))}
                required
              />
            </div>
            <div className="form-group" style={{ flex: '1 1 180px', minWidth: 160 }}>
              <label>Friendly Name</label>
              <input
                type="text"
                className="form-control"
                placeholder="Main outbound"
                value={addForm.friendlyName}
                onChange={e => setAddForm(f => ({ ...f, friendlyName: e.target.value }))}
              />
            </div>
            <div className="form-group" style={{ flex: '1 1 180px', minWidth: 160 }}>
              <label>Connection ID <span style={{ fontSize: 11, opacity: 0.6 }}>(optional)</span></label>
              <input
                type="text"
                className="form-control"
                placeholder="Telnyx App ID"
                value={addForm.connectionId}
                onChange={e => setAddForm(f => ({ ...f, connectionId: e.target.value }))}
              />
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', paddingBottom: 4 }}>
              <button type="submit" className="action-btn next" disabled={adding}>
                {adding ? 'Adding…' : 'Add'}
              </button>
              <button type="button" className="action-btn delete" onClick={() => setShowAdd(false)}>
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Table */}
      <div className="table-section">
        <div className="table-section-header">
          <h3>Your Telnyx Numbers</h3>
          <span className="table-section-count">{filtered.length} numbers</span>
        </div>
        <div className="table-container">
          {loading ? (
            <div className="table-empty">Loading…</div>
          ) : filtered.length === 0 ? (
            <div className="table-empty">
              {numbers.length === 0
                ? 'No numbers yet. Click "Sync from Telnyx" to pull numbers from your Telnyx account, or add them manually.'
                : 'No numbers match your search.'}
            </div>
          ) : (
            <table className="campaigns-table">
              <thead>
                <tr>
                  <th>Phone Number</th>
                  <th>Friendly Name</th>
                  <th>Connection ID</th>
                  <th>Status</th>
                  <th>Dial Count</th>
                  <th>Imported At</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(n => (
                  <tr key={n._id}>
                    <td><strong>{n.phoneNumber}</strong></td>
                    <td>{n.friendlyName || '—'}</td>
                    <td><code style={{ fontSize: 11 }}>{n.connectionId || '—'}</code></td>
                    <td>
                      <span className={`status-badge ${n.status === 'active' ? 'running' : 'paused'}`}>
                        {n.status}
                      </span>
                    </td>
                    <td>{n.dialCount || 0}</td>
                    <td>{new Date(n.importedAt || n.createdAt).toLocaleDateString()}</td>
                    <td>
                      <button
                        className="action-btn delete"
                        onClick={() => handleDelete(n._id, n.phoneNumber)}
                        title="Remove"
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
