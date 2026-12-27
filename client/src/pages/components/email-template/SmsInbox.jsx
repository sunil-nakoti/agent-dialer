// client/src/pages/components/email-template/SmsInbox.jsx
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Send, MessageSquare, Phone, RefreshCw, Search, Check, CheckCheck, Users, Mail, Plus, Bot, Sparkles, X } from 'lucide-react';
import apiClient from '../../../utils/apiClient';
import { toast } from 'react-toastify';
import { COUNTRY_PREFIX_OPTIONS, applyCountryPrefix } from '@/utils/countryPrefixes';
import '@/css/SmsInbox.css';

// ── Helpers ───────────────────────────────────────────────────────────────────
const formatTime = (dateStr) => {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  const now = new Date();
  const diffMs = now - d;
  const diffDays = Math.floor(diffMs / 86400000);
  if (diffDays === 0) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

export default function SmsInbox() {
  const [numbers, setNumbers]         = useState([]);
  const [messages, setMessages]       = useState([]);
  const [selected, setSelected]       = useState(null);    // contact phone
  const [selectedTo, setSelectedTo]   = useState(null);    // our phone
  const [thread, setThread]           = useState([]);
  const [replyText, setReplyText]     = useState('');
  const [sending, setSending]         = useState(false);
  const [loading, setLoading]         = useState(true);
  const [refreshing, setRefreshing]   = useState(false);
  const [search, setSearch]           = useState('');
  const threadBottomRef = useRef(null);

  // Direct Compose New Message modal
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeFrom, setComposeFrom] = useState('');
  const [composePrefix, setComposePrefix] = useState('+1');
  const [composeTo, setComposeTo]     = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeSending, setComposeSending] = useState(false);

  // AI Agent Messaging state
  const [aiAgents, setAiAgents]       = useState([]);
  const [aiAgentId, setAiAgentId]     = useState('');
  const [aiAutoReply, setAiAutoReply] = useState(false);
  const [aiSimEnabled, setAiSimEnabled] = useState(false);
  const [aiDrafting, setAiDrafting]   = useState(false);
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [aiSaving, setAiSaving]       = useState(false);

  // ── Fetch inbox data ────────────────────────────────────────────────────────
  const fetchInbox = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const res = await apiClient.get('/api/sms/inbox', {
        params: { limit: 150, search: search || undefined },
      });
      const nums = res.data.numbers || [];
      const msgs = res.data.messages || [];
      setNumbers(nums);
      setMessages(msgs);

      // Auto-select first number if none selected
      if (!selectedTo && nums.length > 0) {
        setSelectedTo(nums[0].phoneNumber);
      }
    } catch {
      if (!silent) toast.error('Failed to load SMS inbox.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [search, selectedTo]);

  useEffect(() => { fetchInbox(); }, [fetchInbox]);

  // Fetch AI SMS configuration + VoiceAgent agents list
  useEffect(() => {
    const loadAiConfig = async () => {
      try {
        const [cfgRes, agentsRes] = await Promise.all([
          apiClient.get('/api/sms/ai-config').catch(() => ({ data: {} })),
          apiClient.get('/api/agentsim/agents').catch(() => ({ data: [] })),
        ]);
        if (cfgRes.data) {
          setAiSimEnabled(Boolean(cfgRes.data.agentSimEnabled));
          setAiAutoReply(Boolean(cfgRes.data.smsAutoReplyEnabled));
          setAiAgentId(cfgRes.data.smsAgentId || '');
        }
        const list = Array.isArray(agentsRes.data) ? agentsRes.data : (agentsRes.data?.agents || []);
        setAiAgents(list);
      } catch { /* silent */ }
    };
    loadAiConfig();
  }, []);

  const handleSaveAiSmsConfig = async () => {
    setAiSaving(true);
    try {
      await apiClient.post('/api/sms/ai-config', {
        smsAutoReplyEnabled: aiAutoReply,
        smsAgentId: aiAgentId,
      });
      toast.success('AI SMS configuration saved!');
      setAiPanelOpen(false);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save AI SMS settings.');
    } finally {
      setAiSaving(false);
    }
  };

  const handleDraftAiReply = async () => {
    if (!selected || !selectedTo) return;
    setAiDrafting(true);
    try {
      const res = await apiClient.post('/api/sms/ai-suggest', {
        contactNumber: selected,
        ourNumber: selectedTo,
        agentId: aiAgentId || undefined,
      });
      if (res.data?.reply) {
        setReplyText(res.data.reply);
        toast.success(
          res.data.appointmentBooked
            ? 'AI drafted reply and booked appointment!'
            : 'AI draft ready — review and click Send!'
        );
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'AI draft failed. Check Settings → Agent Simulator.');
    } finally {
      setAiDrafting(false);
    }
  };

  const handleComposeSend = async (e) => {
    e.preventDefault();
    const formattedTo = applyCountryPrefix(composeTo, composePrefix);
    const fromDid = composeFrom || selectedTo || numbers[0]?.phoneNumber;
    if (!fromDid || !formattedTo || !composeBody.trim()) {
      toast.error('Please pick your number, enter recipient phone, and write a message.');
      return;
    }
    setComposeSending(true);
    try {
      const res = await apiClient.post('/api/sms/reply', {
        from: fromDid,
        to: formattedTo,
        body: composeBody.trim(),
      });
      if (res.data?.sms) {
        setMessages(prev => [...prev, res.data.sms]);
      }
      setSelectedTo(fromDid);
      setSelected(formattedTo);
      setComposeTo('');
      setComposeBody('');
      setComposeOpen(false);
      toast.success(`SMS sent to ${formattedTo}!`);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to send SMS.');
    } finally {
      setComposeSending(false);
    }
  };

  // Poll every 15s for fresh incoming SMS
  useEffect(() => {
    const id = setInterval(() => fetchInbox(true), 15000);
    return () => clearInterval(id);
  }, [fetchInbox]);

  // ── Build active conversation thread ────────────────────────────────────────
  useEffect(() => {
    if (!selected || !selectedTo) {
      setThread([]);
      return;
    }
    const t = messages
      .filter(m =>
        (m.from === selected && m.to === selectedTo) ||
        (m.from === selectedTo && m.to === selected)
      )
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    setThread(t);
  }, [selected, selectedTo, messages]);

  // Scroll to bottom of chat
  useEffect(() => {
    threadBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [thread]);

  // ── Mark thread as read ─────────────────────────────────────────────────────
  const markThreadRead = useCallback(async (toNumber) => {
    try {
      await apiClient.patch('/api/sms/thread-read', { number: toNumber });
      setNumbers(prev => prev.map(n => n.phoneNumber === toNumber ? { ...n, unread: 0 } : n));
      setMessages(prev => prev.map(m => m.to === toNumber ? { ...m, isRead: true } : m));
    } catch { /* silent */ }
  }, []);

  const openThread = (contactNum, ourNum) => {
    setSelected(contactNum);
    setSelectedTo(ourNum);
    setReplyText('');
    markThreadRead(ourNum);
  };

  // ── Send reply ──────────────────────────────────────────────────────────────
  const handleSendReply = async (e) => {
    e?.preventDefault?.();
    if (!replyText.trim() || !selected || !selectedTo) return;
    setSending(true);
    try {
      const res = await apiClient.post('/api/sms/reply', {
        to: selected,
        from: selectedTo,
        body: replyText.trim(),
      });
      if (res.data.sms) {
        setMessages(prev => [...prev, res.data.sms]);
      }
      setReplyText('');
      toast.success('SMS sent successfully!');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to send SMS.');
    } finally {
      setSending(false);
    }
  };

  // ── Aggregate conversation groups ───────────────────────────────────────────
  const conversations = (() => {
    const map = new Map();
    messages.forEach(m => {
      const contactNum = m.direction === 'inbound' ? m.from : m.to;
      const ourNum     = m.direction === 'inbound' ? m.to   : m.from;
      const key = `${contactNum}__${ourNum}`;
      if (!map.has(key) || new Date(m.createdAt) > new Date(map.get(key).lastMsg.createdAt)) {
        map.set(key, { contactNum, ourNum, lastMsg: m, unread: 0 });
      }
    });

    messages.filter(m => !m.isRead && m.direction === 'inbound').forEach(m => {
      const key = `${m.from}__${m.to}`;
      if (map.has(key)) map.get(key).unread++;
    });

    return Array.from(map.values()).sort(
      (a, b) => new Date(b.lastMsg.createdAt) - new Date(a.lastMsg.createdAt)
    );
  })();

  const totalUnread = numbers.reduce((acc, n) => acc + (n.unread || 0), 0);
  const filteredConvos = conversations.filter(c => !selectedTo || c.ourNum === selectedTo);

  return (
    <div className="sms-inbox-dashboard">

      {/* Header */}
      <div className="sms-inbox-header">
        <div>
          <h4>
            <MessageSquare size={24} style={{ color: '#667eea' }} />
            SMS Inbox
          </h4>
          <div className="subtitle">
            Centralized messaging dashboard — manage replies across all your telephony numbers
          </div>
          <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>
            <strong>Tip:</strong> Select a number on the left to view threads, click <strong>+ New Message</strong> to text directly, or use <strong>Connect AI Agent</strong> for automatic or AI-drafted replies (handles STOP/HELP automatically).
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="btn btn-primary"
            onClick={() => {
              setComposeFrom(selectedTo || numbers[0]?.phoneNumber || '');
              setComposeOpen(true);
            }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Plus size={15} />
            New Message
          </button>
          <button
            className="btn btn-light"
            onClick={() => setAiPanelOpen(v => !v)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              borderColor: aiAutoReply ? '#10b981' : undefined,
              color: aiAutoReply ? '#047857' : undefined,
            }}
          >
            <Bot size={15} />
            {aiAutoReply ? 'AI Auto-Reply: ON' : 'Connect AI Agent'}
          </button>
          <button
            className="btn btn-light"
            onClick={() => fetchInbox(true)}
            disabled={refreshing}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <RefreshCw size={15} style={{ animation: refreshing ? 'spin 1s linear infinite' : 'none' }} />
            Refresh
          </button>
        </div>
      </div>

      {/* AI SMS Auto-Pilot Settings Drawer */}
      {aiPanelOpen && (
        <div style={{
          background: '#fff', border: '1px solid #cbd5e1', borderRadius: 12,
          padding: '14px 18px', marginBottom: 16, display: 'flex', flexWrap: 'wrap',
          alignItems: 'center', justifyContent: 'space-between', gap: 12
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <Bot size={20} style={{ color: '#6366f1' }} />
            <div>
              <strong style={{ fontSize: 14 }}>VoiceAgent SMS AI Connection</strong>
              <div style={{ fontSize: 12, color: '#64748b' }}>
                {aiSimEnabled
                  ? 'Select an AI agent to draft replies or automatically answer incoming SMS (handles STOP/HELP & Appointment booking).'
                  : 'Enable VoiceAgent in Settings → Agent Simulator first to power AI SMS.'}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <select
              value={aiAgentId}
              onChange={(e) => setAiAgentId(e.target.value)}
              style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}
            >
              <option value="">-- Select AI Agent --</option>
              {aiAgents.map(a => (
                <option key={a.id || a._id} value={a.id || a._id}>{a.name} ({a.role || 'AI'})</option>
              ))}
            </select>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={aiAutoReply}
                onChange={(e) => setAiAutoReply(e.target.checked)}
              />
              Auto-Reply Inbound SMS
            </label>
            <button className="btn btn-primary" onClick={handleSaveAiSmsConfig} disabled={aiSaving}>
              {aiSaving ? 'Saving…' : 'Save AI Config'}
            </button>
          </div>
        </div>
      )}

      {/* Stats Cards Row (matching Contact Dashboard) */}
      <div className="sms-stats-grid">
        <div className="sms-stat-card">
          <div>
            <div className="sms-stat-label">Active Numbers</div>
            <div className="sms-stat-value">{numbers.length}</div>
          </div>
          <div className="sms-stat-icon purple">
            <Phone size={20} />
          </div>
        </div>

        <div className="sms-stat-card">
          <div>
            <div className="sms-stat-label">Conversations</div>
            <div className="sms-stat-value">{conversations.length}</div>
          </div>
          <div className="sms-stat-icon blue">
            <Users size={20} />
          </div>
        </div>

        <div className="sms-stat-card">
          <div>
            <div className="sms-stat-label">Unread Messages</div>
            <div className="sms-stat-value" style={{ color: totalUnread > 0 ? '#ff6500' : '#0f172a' }}>
              {totalUnread}
            </div>
          </div>
          <div className="sms-stat-icon orange">
            <Mail size={20} />
          </div>
        </div>

        <div className="sms-stat-card">
          <div>
            <div className="sms-stat-label">Total Messages</div>
            <div className="sms-stat-value">{messages.length}</div>
          </div>
          <div className="sms-stat-icon green">
            <MessageSquare size={20} />
          </div>
        </div>
      </div>

      {/* Main 3-Column Inbox Card */}
      <div className="sms-inbox-window">

        {/* ── COLUMN 1: Your Numbers ────────────────────────────────────────── */}
        <div className="sms-numbers-sidebar">
          <div className="sms-numbers-header">
            Your Numbers ({numbers.length})
          </div>
          <div className="sms-numbers-list">
            {loading && numbers.length === 0 ? (
              <div style={{ padding: 20, textAlign: 'center', color: '#94a3b8', fontSize: 12 }}>
                Loading numbers…
              </div>
            ) : numbers.length === 0 ? (
              <div style={{ padding: 20, textAlign: 'center', color: '#94a3b8', fontSize: 12 }}>
                No active phone numbers found
              </div>
            ) : (
              numbers.map(n => {
                const isActive = selectedTo === n.phoneNumber;
                return (
                  <div
                    key={n.phoneNumber}
                    className={`sms-number-item${isActive ? ' active' : ''}`}
                    onClick={() => {
                      setSelectedTo(n.phoneNumber);
                      setSelected(null);
                    }}
                  >
                    <div className="sms-number-avatar">
                      {n.phoneNumber.slice(-4)}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="sms-number-phone">{n.phoneNumber}</div>
                      <div className="sms-number-label">{n.friendlyName || 'Active DID'}</div>
                    </div>
                    {n.unread > 0 && (
                      <span className="sms-unread-pill">{n.unread}</span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* ── COLUMN 2: Conversations List ──────────────────────────────────── */}
        <div className="sms-convos-panel">
          <div className="sms-search-bar">
            <Search size={15} style={{ color: '#94a3b8' }} />
            <input
              type="text"
              placeholder="Search conversations…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>

          <div className="sms-convos-list">
            {filteredConvos.length === 0 ? (
              <div className="sms-empty-placeholder">
                <MessageSquare size={32} style={{ color: '#cbd5e1' }} />
                <p>No conversations found</p>
              </div>
            ) : (
              filteredConvos.map(conv => {
                const isSelected = selected === conv.contactNum && selectedTo === conv.ourNum;
                return (
                  <div
                    key={`${conv.contactNum}__${conv.ourNum}`}
                    className={`sms-convo-item${isSelected ? ' active' : ''}`}
                    onClick={() => openThread(conv.contactNum, conv.ourNum)}
                  >
                    <div className="sms-convo-avatar">
                      {conv.contactNum.slice(-2)}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="sms-convo-top">
                        <span className="sms-convo-phone">{conv.contactNum}</span>
                        <span className="sms-convo-time">{formatTime(conv.lastMsg.createdAt)}</span>
                      </div>
                      <div className="sms-convo-preview">
                        {conv.lastMsg.direction === 'outbound' && (
                          <span style={{ color: '#667eea', fontWeight: 600, marginRight: 4 }}>You: </span>
                        )}
                        {conv.lastMsg.body || '(media)'}
                      </div>
                    </div>
                    {conv.unread > 0 && (
                      <span className="sms-unread-pill">{conv.unread}</span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* ── COLUMN 3: Active Thread ───────────────────────────────────────── */}
        <div className="sms-thread-panel">
          {selected && selectedTo ? (
            <>
              {/* Thread Header */}
              <div className="sms-thread-header">
                <div className="sms-number-avatar">
                  {selected.slice(-4)}
                </div>
                <div>
                  <div className="contact-name">{selected}</div>
                  <div className="contact-sub">Replying from DID: <strong>{selectedTo}</strong></div>
                </div>
              </div>

              {/* Thread Message History */}
              <div className="sms-thread-messages">
                {thread.length === 0 ? (
                  <div className="sms-empty-placeholder">
                    <MessageSquare size={32} style={{ color: '#cbd5e1' }} />
                    <p>Start a conversation with {selected}</p>
                  </div>
                ) : (
                  thread.map(msg => {
                    const isOut = msg.direction === 'outbound';
                    return (
                      <div
                        key={msg._id}
                        className={`sms-bubble ${isOut ? 'outgoing' : 'incoming'}`}
                      >
                        <div className="sms-bubble-text">{msg.body}</div>
                        <div className="sms-bubble-meta">
                          <span>{formatTime(msg.createdAt)}</span>
                          {msg.aiGenerated && (
                            <span style={{ fontSize: 10, marginLeft: 6, opacity: 0.85 }}>🤖 AI</span>
                          )}
                          {isOut && <CheckCheck size={13} style={{ marginLeft: 3 }} />}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={threadBottomRef} />
              </div>

              {/* Reply Bar */}
              <form className="sms-reply-bar" onSubmit={handleSendReply}>
                <textarea
                  className="sms-reply-input"
                  rows={2}
                  placeholder={`Reply to ${selected}…`}
                  value={replyText}
                  onChange={e => setReplyText(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendReply();
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={handleDraftAiReply}
                  disabled={aiDrafting}
                  title="Generate AI Draft Reply"
                  style={{
                    padding: '8px 12px', borderRadius: 10, border: '1px solid #c7d2fe',
                    background: '#eef2ff', color: '#4338ca', fontSize: 12, fontWeight: 600,
                    display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer', flexShrink: 0
                  }}
                >
                  <Sparkles size={14} />
                  {aiDrafting ? 'Drafting…' : 'AI Draft'}
                </button>
                <button
                  type="submit"
                  className="sms-send-btn"
                  disabled={sending || !replyText.trim()}
                  title="Send message"
                >
                  <Send size={18} />
                </button>
              </form>
            </>
          ) : (
            <div className="sms-empty-placeholder">
              <MessageSquare size={44} style={{ color: '#cbd5e1', marginBottom: 8 }} />
              <h5 style={{ color: '#475569', fontWeight: 700 }}>Select a Conversation</h5>
              <p>Choose any conversation from the list to view chat history and send replies.</p>
            </div>
          )}
        </div>

      </div>

      {/* Compose New SMS Modal */}
      {composeOpen && (
        <div style={{
          position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)',
          zIndex: 1060, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16
        }}>
          <form onSubmit={handleComposeSend} style={{
            background: '#fff', borderRadius: 14, width: '100%', maxWidth: 460,
            padding: 24, boxShadow: '0 20px 50px rgba(0,0,0,0.25)'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h5 style={{ margin: 0, fontWeight: 700 }}>Send Direct SMS Message</h5>
              <button type="button" onClick={() => setComposeOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>From Number (Your DID)</label>
              <select
                value={composeFrom}
                onChange={(e) => setComposeFrom(e.target.value)}
                required
                style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}
              >
                <option value="">-- Select Number --</option>
                {numbers.map(n => (
                  <option key={n.phoneNumber} value={n.phoneNumber}>
                    {n.phoneNumber} ({n.source?.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>To Recipient Number</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <select
                  value={composePrefix}
                  onChange={(e) => setComposePrefix(e.target.value)}
                  style={{ width: 150, padding: '8px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}
                >
                  {COUNTRY_PREFIX_OPTIONS.map(opt => (
                    <option key={opt.code} value={opt.code}>{opt.label}</option>
                  ))}
                </select>
                <input
                  type="text"
                  value={composeTo}
                  onChange={(e) => setComposeTo(e.target.value)}
                  placeholder="9876543210 or +919876543210"
                  required
                  style={{ flex: 1, padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}
                />
              </div>
            </div>
            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Message</label>
              <textarea
                rows={4}
                value={composeBody}
                onChange={(e) => setComposeBody(e.target.value)}
                placeholder="Type your SMS message…"
                required
                style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-light" onClick={() => setComposeOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={composeSending}>
                {composeSending ? 'Sending…' : 'Send SMS'}
              </button>
            </div>
          </form>
        </div>
      )}

    </div>
  );
}
