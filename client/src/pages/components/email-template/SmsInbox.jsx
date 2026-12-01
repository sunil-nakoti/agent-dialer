// client/src/pages/components/email-template/SmsInbox.jsx
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Send, MessageSquare, Phone, RefreshCw, Search, Check, CheckCheck, Users, Mail } from 'lucide-react';
import apiClient from '../../../utils/apiClient';
import { toast } from 'react-toastify';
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
        </div>
        <div>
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

    </div>
  );
}
