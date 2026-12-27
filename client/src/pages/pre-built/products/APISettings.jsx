import { useState, useEffect } from 'react';
import { Eye, Check, Phone, RefreshCw, XCircle, Link, Zap, Radio } from 'lucide-react';
import apiClient from '../../../utils/apiClient';

export default function APISettings() {
  const [provider,           setProvider]           = useState('twilio');
  const [showToken,          setShowToken]           = useState(false);
  // Twilio
  const [accountSID,         setAccountSID]         = useState('');
  const [authToken,          setAuthToken]           = useState('');
  const [byocTrunkSid,       setByocTrunkSid]       = useState('');
  // Telnyx
  const [telnyxApiKey,       setTelnyxApiKey]       = useState('');
  const [telnyxConnectionId, setTelnyxConnectionId] = useState('');
  // Plivo
  const [plivoAuthId,        setPlivoAuthId]        = useState('');
  const [plivoAuthToken,     setPlivoAuthToken]     = useState('');
  const [plivoAppId,         setPlivoAppId]         = useState('');
  // UI state
  const [isVerifying,        setIsVerifying]         = useState(false);
  const [isLoading,          setIsLoading]           = useState(true);
  const [isSaving,           setIsSaving]            = useState(false);
  const [isConfiguringSms,   setIsConfiguringSms]    = useState(false);
  const [message,            setMessage]             = useState(null);

  useEffect(() => {
    const fetchSettings = async () => {
      try {
        const res = await apiClient.get('/api/settings');
        const d = res.data;
        setProvider(d.provider || 'twilio');
        setAccountSID(d.accountSID   || '');
        setAuthToken(d.authToken     || '');
        setByocTrunkSid(d.byocTrunkSid || '');
        setTelnyxApiKey(d.telnyxApiKey       || '');
        setTelnyxConnectionId(d.telnyxConnectionId || '');
        setPlivoAuthId(d.plivoAuthId        || '');
        setPlivoAuthToken(d.plivoAuthToken  || '');
        setPlivoAppId(d.plivoAppId          || '');
        setMessage({ type: 'success', text: d.message });
      } catch (error) {
        setMessage({ type: 'error', text: error.response?.data?.message || 'Error loading settings.' });
      } finally {
        setIsLoading(false);
      }
    };
    fetchSettings();
  }, []);

  const handleSave = async () => {
    setIsSaving(true);
    setMessage(null);
    try {
      const payload = { provider };
      if (provider === 'telnyx') {
        payload.telnyxApiKey       = telnyxApiKey;
        payload.telnyxConnectionId = telnyxConnectionId;
      } else if (provider === 'plivo') {
        payload.plivoAuthId    = plivoAuthId;
        payload.plivoAuthToken = plivoAuthToken;
        payload.plivoAppId     = plivoAppId.trim() || null;
      } else {
        payload.accountSID   = accountSID;
        payload.authToken    = authToken;
        payload.byocTrunkSid = byocTrunkSid.trim() || null;
      }
      const res = await apiClient.post('/api/settings', payload);
      setMessage({ type: 'success', text: res.data.message });
    } catch (error) {
      setMessage({ type: 'error', text: error.response?.data?.message || 'Failed to save.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleVerify = async () => {
    setIsVerifying(true);
    setMessage(null);
    try {
      const payload = { provider };
      if (provider === 'telnyx') {
        payload.telnyxApiKey = telnyxApiKey;
      } else if (provider === 'plivo') {
        payload.plivoAuthId    = plivoAuthId;
        payload.plivoAuthToken = plivoAuthToken;
      } else {
        payload.accountSID = accountSID;
        payload.authToken  = authToken;
      }
      const res = await apiClient.post('/api/settings/verify', payload);
      setMessage({ type: 'success', text: res.data.message });
    } catch (error) {
      setMessage({ type: 'error', text: error.response?.data?.message || 'Verification failed.' });
    } finally {
      setIsVerifying(false);
    }
  };

  const handleConfigureSmsWebhooks = async () => {
    setIsConfiguringSms(true);
    setMessage(null);
    try {
      const res = await apiClient.post('/api/twilio/configure-sms-webhooks');
      setMessage({ type: 'success', text: res.data.message });
    } catch (error) {
      setMessage({ type: 'error', text: error.response?.data?.message || 'Failed to configure SMS webhooks.' });
    } finally {
      setIsConfiguringSms(false);
    }
  };

  if (isLoading) return <div className="panel">Loading settings…</div>;

  return (
    <div className="panel">
      <div className="provider-section">
        <h2 className="section-title">Voice Provider</h2>

        {/* Provider Selector */}
        <div className="provider-options">
          <div
            className={`provider-card ${provider === 'twilio' ? 'active' : ''}`}
            onClick={() => setProvider('twilio')}
            style={{ cursor: 'pointer' }}
          >
            <Phone className="provider-icon" />
            <span style={{ fontWeight: 700, fontSize: 13 }}>Twilio</span>
            {provider === 'twilio' && (
              <div className="status-badge enabled">
                <div className="status-dot" /> Active
              </div>
            )}
          </div>
          <div
            className={`provider-card ${provider === 'telnyx' ? 'active' : ''}`}
            onClick={() => setProvider('telnyx')}
            style={{ cursor: 'pointer', marginLeft: 12 }}
          >
            <Zap className="provider-icon" />
            <span style={{ fontWeight: 700, fontSize: 13 }}>Telnyx</span>
            {provider === 'telnyx' && (
              <div className="status-badge enabled">
                <div className="status-dot" /> Active
              </div>
            )}
          </div>
          <div
            className={`provider-card ${provider === 'plivo' ? 'active' : ''}`}
            onClick={() => setProvider('plivo')}
            style={{ cursor: 'pointer', marginLeft: 12 }}
          >
            <Radio className="provider-icon" />
            <span style={{ fontWeight: 700, fontSize: 13 }}>Plivo</span>
            {provider === 'plivo' && (
              <div className="status-badge enabled">
                <div className="status-dot" /> Active
              </div>
            )}
          </div>
        </div>

        {/* Status message */}
        {message && (
          <div className={`status-message ${message.type}`}>
            {message.type === 'success' ? <Check className="check-icon" /> : <XCircle className="check-icon" />}
            <span className="status-text">{message.text}</span>
          </div>
        )}

        <div className="credentials-section">
          {/* ── TWILIO FIELDS ─────────────────────────────────────── */}
          {provider === 'twilio' && (
            <>
              <div className="credential-row">
                <label className="credential-label">Account SID</label>
                <div className="credential-input-container">
                  <input
                    id="accountSID"
                    type="text"
                    className="credential-input"
                    value={accountSID}
                    onChange={e => setAccountSID(e.target.value)}
                    placeholder="ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                  />
                </div>
              </div>

              <div className="credential-row">
                <label className="credential-label">Auth Token</label>
                <div className="credential-input-container">
                  <input
                    id="authToken"
                    type={showToken ? 'text' : 'password'}
                    className="credential-input"
                    value={authToken}
                    onChange={e => setAuthToken(e.target.value)}
                    placeholder="Your Twilio Auth Token"
                  />
                  <button className="toggle-visibility" onClick={() => setShowToken(!showToken)}>
                    <Eye className="eye-icon" />
                  </button>
                </div>
              </div>

              <div className="credential-row">
                <label className="credential-label">
                  BYOC Trunk SID
                  <span style={{ fontSize: 11, color: '#6b7280', fontWeight: 400, marginLeft: 6 }}>(Optional — BulkVS)</span>
                </label>
                <div className="credential-input-container">
                  <input
                    id="byocTrunkSid"
                    type="text"
                    className="credential-input"
                    value={byocTrunkSid}
                    onChange={e => setByocTrunkSid(e.target.value)}
                    placeholder="BCxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                  />
                  <Link className="eye-icon" style={{ opacity: 0.4 }} size={16} />
                </div>
                <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 4, marginLeft: 2 }}>
                  From BulkVS — starts with <code>BC...</code> Leave blank if not using BYOC.
                </p>
              </div>
            </>
          )}

          {/* ── TELNYX FIELDS ─────────────────────────────────────── */}
          {provider === 'telnyx' && (
            <>
              <div style={{ background: 'rgba(139,92,246,0.08)', border: '1px solid rgba(139,92,246,0.2)', borderRadius: 8, padding: '12px 16px', marginBottom: 20 }}>
                <p style={{ margin: 0, fontSize: 13, color: '#a78bfa' }}>
                  <strong>Telnyx Setup:</strong> You need a <strong>TeXML App</strong> or <strong>Call Control Application</strong> created in your{' '}
                  <a href="https://portal.telnyx.com/#/app/call-control/applications" target="_blank" rel="noreferrer" style={{ color: '#c4b5fd' }}>
                    Telnyx Portal
                  </a>
                  . Set its webhook URL to: <code style={{ fontSize: 11 }}>{window.location.origin}/api/dialer/outbound-ivr</code>
                </p>
              </div>

              <div className="credential-row">
                <label className="credential-label">Telnyx API Key</label>
                <div className="credential-input-container">
                  <input
                    id="telnyxApiKey"
                    type={showToken ? 'text' : 'password'}
                    className="credential-input"
                    value={telnyxApiKey}
                    onChange={e => setTelnyxApiKey(e.target.value)}
                    placeholder="KEY01xxxxxxxxxxxxxxxxxxxxxxxx (from Telnyx portal)"
                  />
                  <button className="toggle-visibility" onClick={() => setShowToken(!showToken)}>
                    <Eye className="eye-icon" />
                  </button>
                </div>
              </div>

              <div className="credential-row">
                <label className="credential-label">
                  TeXML App / Connection ID
                </label>
                <div className="credential-input-container">
                  <input
                    id="telnyxConnectionId"
                    type="text"
                    className="credential-input"
                    value={telnyxConnectionId}
                    onChange={e => setTelnyxConnectionId(e.target.value)}
                    placeholder="e.g. 1293384261075968122"
                  />
                </div>
                <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 4, marginLeft: 2 }}>
                  Found in your Telnyx portal → Call Control Applications → App ID.
                </p>
              </div>
            </>
          )}

          {/* ── PLIVO FIELDS ──────────────────────────────────────── */}
          {provider === 'plivo' && (
            <>
              <div style={{
                background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.28)',
                borderRadius: 8, padding: '10px 14px', marginBottom: 16, fontSize: 12.5, color: '#34d399',
              }}>
                <strong>Plivo Setup:</strong> Find your <strong>Auth ID</strong> and <strong>Auth Token</strong> on the{' '}
                <a href="https://console.plivo.com/dashboard/" target="_blank" rel="noreferrer" style={{ color: '#6ee7b7', textDecoration: 'underline' }}>
                  Plivo Console Overview
                </a>{' '}
                (stored encrypted AES-256-GCM). After saving, open the <strong>Plivo Numbers</strong> tab and click <strong>Sync from Plivo</strong>.
              </div>

              <div className="credential-group">
                <label className="credential-label">Plivo Auth ID</label>
                <div className="input-container">
                  <input
                    id="plivoAuthId"
                    type="text"
                    className="credential-input"
                    value={plivoAuthId}
                    onChange={e => setPlivoAuthId(e.target.value)}
                    placeholder="MAxxxxxxxxxxxxxxxxxx (from Plivo Console)"
                  />
                </div>
              </div>

              <div className="credential-group">
                <label className="credential-label">Plivo Auth Token</label>
                <div className="input-container">
                  <input
                    id="plivoAuthToken"
                    type={showToken ? 'text' : 'password'}
                    className="credential-input"
                    value={plivoAuthToken}
                    onChange={e => setPlivoAuthToken(e.target.value)}
                    placeholder="Your Plivo Auth Token (encrypted at rest)"
                  />
                  <Eye className="eye-icon" onClick={() => setShowToken(s => !s)} style={{ cursor: 'pointer' }} />
                </div>
              </div>

              <div className="credential-group">
                <label className="credential-label">Plivo App ID <span style={{ fontSize: 11, fontWeight: 400, color: '#9ca3af' }}>(optional — for inbound voice/SMS routing)</span></label>
                <div className="input-container">
                  <input
                    id="plivoAppId"
                    type="text"
                    className="credential-input"
                    value={plivoAppId}
                    onChange={e => setPlivoAppId(e.target.value)}
                    placeholder="e.g. 1234567890123456"
                  />
                </div>
              </div>
            </>
          )}

          {/* Action Buttons */}
          <div className="button-row">
            <button
              className="save-button1"
              id="btn-save-settings"
              onClick={handleSave}
              disabled={isSaving}
            >
              {isSaving ? 'Saving…' : 'Save Changes'}
            </button>
            <button
              className={`verify-button ${isVerifying ? 'verifying' : ''}`}
              id="btn-verify-credentials"
              onClick={handleVerify}
              disabled={isVerifying}
            >
              <RefreshCw className={`refresh-icon ${isVerifying ? 'spinning' : ''}`} />
              {isVerifying ? 'Verifying…' : 'Verify Credentials'}
            </button>
          </div>

          {/* SMS Webhook Config (Twilio only) */}
          {provider === 'twilio' && (
            <div style={{ marginTop: 24, paddingTop: 20, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
              <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 6, color: '#e2e8f0' }}>
                SMS Inbox Setup
              </h3>
              <p style={{ fontSize: 12, color: '#9ca3af', marginBottom: 12 }}>
                Click to configure your BulkVS numbers to receive SMS messages in the inbox.
                Run this once after saving credentials.
              </p>
              <button
                className="save-button1"
                id="btn-configure-sms"
                onClick={handleConfigureSmsWebhooks}
                disabled={isConfiguringSms}
                style={{ background: 'linear-gradient(135deg, #7c3aed, #4f46e5)', minWidth: 220 }}
              >
                {isConfiguringSms ? 'Configuring…' : '⚡ Configure SMS Webhooks'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}