// client/src/pages/pre-built/products/PlivoNumbers.jsx
import { useState, useEffect } from 'react';
import { RefreshCw, Plus, Trash2, Radio } from 'lucide-react';
import apiClient from '../../../utils/apiClient';
import { toast } from 'react-toastify';
import '@/css/AutoDialer.css';

export default function PlivoNumbers() {
  const [numbers, setNumbers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [addForm, setAddForm] = useState({ phoneNumber: '', friendlyName: '', appId: '' });
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');

  const fetchNumbers = async () => {
    setLoading(true);
    try {
      const res = await apiClient.get('/api/plivo-numbers');
      setNumbers(res.data.numbers || []);
    } catch {
      toast.error('Failed to load Plivo numbers.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchNumbers(); }, []);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await apiClient.post('/api/plivo-numbers/sync');
      toast.success(res.data.message);
      fetchNumbers();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Sync failed. Check your Plivo Auth ID & Auth Token in Provider Settings.');
    } finally {
      setSyncing(false);
    }
  };

  const handleAdd = async (e) => {
    e.preventDefault();
    setAdding(true);
    try {
      await apiClient.post('/api/plivo-numbers', addForm);
      toast.success('Plivo number added.');
      setAddForm({ phoneNumber: '', friendlyName: '', appId: '' });
      setShowAdd(false);
      fetchNumbers();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to add Plivo number.');
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (id, phone) => {
    if (!window.confirm(`Remove ${phone}?`)) return;
    try {
      await apiClient.delete(`/api/plivo-numbers/${id}`);
      toast.success('Removed.');
      setNumbers(prev => prev.filter(n => n._id !== id));
    } catch {
      toast.error('Delete failed.');
    }
  };

  const filtered = numbers.filter(n =>
    !search ||
    n.phoneNumber.includes(search) ||
    (n.friendlyName || '').toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="auto-dialer-container">
      {/* Header */}
      <div className="page-header">
        <h1><Radio size={20} style={{ marginRight: 8, verticalAlign: 'middle' }} />Plivo Numbers</h1>
        <p className="subtitle">Manage your Plivo caller IDs for outbound campaigns, manual bridge calls, AI voice, and SMS Inbox.</p>
      </div>

      {/* Actions bar */}
      <div style={{ display: 'flex', gap: 10, marginBottom: 20, flexWrap: 'wrap', alignItems: 'center' }}>
        <button className="action-btn next" onClick={() => setShowAdd(s => !s)}>
          <Plus size={14} style={{ marginRight: 4 }} /> Add Number
        </button>
        <button className="action-btn rerun" onClick={handleSync} disabled={syncing}>
          <RefreshCw size={14} style={{ marginRight: 4, animation: syncing ? 'spin 1s linear infinite' : 'none' }} />
          {syncing ? 'Syncing…' : 'Sync from Plivo'}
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
              <h3>Add Plivo Number</h3>
              <small>Enter a number active on your Plivo account in E.164 format (e.g. +12025551234 or +919876543210)</small>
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
              <label>Plivo App ID <span style={{ fontSize: 11, opacity: 0.6 }}>(optional)</span></label>
              <input
                type="text"
                className="form-control"
                placeholder="Plivo XML Application ID"
                value={addForm.appId}
                onChange={e => setAddForm(f => ({ ...f, appId: e.target.value }))}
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
          <h3>Your Plivo Numbers</h3>
          <span className="table-section-count">{filtered.length} numbers</span>
        </div>
        <div className="table-container">
          {loading ? (
            <div className="table-empty">Loading…</div>
          ) : filtered.length === 0 ? (
            <div className="table-empty">
              {numbers.length === 0
                ? 'No Plivo numbers yet. Save your Plivo credentials in Provider Settings and click "Sync from Plivo", or add a number manually.'
                : 'No numbers match your search.'}
            </div>
          ) : (
            <table className="campaigns-table">
              <thead>
                <tr>
                  <th>Phone Number</th>
                  <th>Alias / Label</th>
                  <th>App ID</th>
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
                    <td><code style={{ fontSize: 11 }}>{n.appId || '—'}</code></td>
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
