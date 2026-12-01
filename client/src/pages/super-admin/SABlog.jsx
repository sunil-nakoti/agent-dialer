// client/src/pages/super-admin/SABlog.jsx
import React, { useState, useEffect, useCallback } from 'react';

// [Hydrogen 4] Original: const API = import.meta.env.VITE_BACKEND_URL || 'https://byocdialer.nksny.com';
const API = import.meta.env.VITE_BACKEND_URL || '';
const ah = () => ({
  'Content-Type': 'application/json',
  Authorization: `Bearer ${localStorage.getItem('token')}`,
});

const CATEGORIES = ['Product', 'Industry', 'Tutorial', 'News', 'Tips'];

const EMPTY_FORM = {
  title: '', slug: '', author: 'BYOC Dialer Team', category: 'Product',
  status: 'draft', featuredImage: '', content: '', excerpt: '',
  metaTitle: '', metaDescription: '', metaKeywords: '', ogImage: '',
};

function toSlug(str) {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function StatusBadge({ status }) {
  const style = {
    display: 'inline-block',
    padding: '2px 10px',
    borderRadius: 12,
    fontSize: 11,
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    background: status === 'published' ? 'rgba(46,213,115,0.15)' : 'rgba(255,255,255,0.08)',
    color: status === 'published' ? '#2ed573' : 'var(--sa-muted)',
    border: `1px solid ${status === 'published' ? 'rgba(46,213,115,0.35)' : 'var(--sa-border)'}`,
  };
  return <span style={style}>{status}</span>;
}

const SABlog = ({ showAlert }) => {
  const [view, setView] = useState('list'); // 'list' | 'editor'
  const [posts, setPosts] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editId, setEditId] = useState(null); // null = create mode
  const [form, setForm] = useState(EMPTY_FORM);
  const [filterStatus, setFilterStatus] = useState('');
  const [search, setSearch] = useState('');

  const LIMIT = 10;

  // ── Fetch posts ─────────────────────────────────────────────────────────────
  const fetchPosts = useCallback(async (pg = 1) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: pg, limit: LIMIT });
      if (filterStatus) params.set('status', filterStatus);
      if (search) params.set('search', search);

      const r = await fetch(`${API}/api/blog?${params}`, { headers: ah() });
      const d = await r.json();
      if (r.ok) {
        setPosts(d.posts || []);
        setTotal(d.total || 0);
        setPages(d.pages || 1);
        setPage(pg);
      } else {
        showAlert('error', d.message || 'Failed to load posts.');
      }
    } catch {
      showAlert('error', 'Network error fetching posts.');
    } finally {
      setLoading(false);
    }
  }, [filterStatus, search, showAlert]);

  useEffect(() => { if (view === 'list') fetchPosts(1); }, [view, fetchPosts]);

  // ── Open editor ─────────────────────────────────────────────────────────────
  const openCreate = () => {
    setEditId(null);
    setForm(EMPTY_FORM);
    setView('editor');
  };

  const openEdit = (post) => {
    setEditId(post._id);
    setForm({
      title: post.title || '',
      slug: post.slug || '',
      author: post.author || 'BYOC Dialer Team',
      category: post.category || 'Product',
      status: post.status || 'draft',
      featuredImage: post.featuredImage || '',
      content: post.content || '',
      excerpt: post.excerpt || '',
      metaTitle: post.metaTitle || '',
      metaDescription: post.metaDescription || '',
      metaKeywords: post.metaKeywords || '',
      ogImage: post.ogImage || '',
    });
    setView('editor');
  };

  // ── Field helpers ────────────────────────────────────────────────────────────
  const setField = (field, value) => setForm(f => ({ ...f, [field]: value }));

  const handleTitleChange = (value) => {
    setForm(f => ({
      ...f,
      title: value,
      // Auto-fill slug only if in create mode or slug hasn't been manually edited
      slug: editId ? f.slug : toSlug(value),
    }));
  };

  // ── Save ─────────────────────────────────────────────────────────────────────
  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) { showAlert('error', 'Title is required.'); return; }
    if (!form.content.trim()) { showAlert('error', 'Content is required.'); return; }

    setSaving(true);
    try {
      const url = editId ? `${API}/api/blog/${editId}` : `${API}/api/blog`;
      const method = editId ? 'PUT' : 'POST';

      const r = await fetch(url, { method, headers: ah(), body: JSON.stringify(form) });
      const d = await r.json();

      if (r.ok) {
        showAlert('success', editId ? '✅ Post updated.' : '✅ Post created.');
        setView('list');
      } else {
        showAlert('error', d.message || 'Save failed.');
      }
    } catch {
      showAlert('error', 'Network error saving post.');
    } finally {
      setSaving(false);
    }
  };

  // ── Delete ───────────────────────────────────────────────────────────────────
  const handleDelete = async (post) => {
    if (!window.confirm(`Delete "${post.title}"? This cannot be undone.`)) return;
    try {
      const r = await fetch(`${API}/api/blog/${post._id}`, { method: 'DELETE', headers: ah() });
      const d = await r.json();
      if (r.ok) {
        showAlert('success', '🗑️ Post deleted.');
        fetchPosts(page);
      } else {
        showAlert('error', d.message || 'Delete failed.');
      }
    } catch {
      showAlert('error', 'Network error deleting post.');
    }
  };

  // ── Toggle publish/draft ──────────────────────────────────────────────────────
  const handleToggleStatus = async (post) => {
    const newStatus = post.status === 'published' ? 'draft' : 'published';
    try {
      const r = await fetch(`${API}/api/blog/${post._id}`, {
        method: 'PUT',
        headers: ah(),
        body: JSON.stringify({ status: newStatus }),
      });
      const d = await r.json();
      if (r.ok) {
        showAlert('success', `Post ${newStatus === 'published' ? 'published' : 'moved to draft'}.`);
        fetchPosts(page);
      } else {
        showAlert('error', d.message || 'Toggle failed.');
      }
    } catch {
      showAlert('error', 'Network error.');
    }
  };

  // ── Render: List View ────────────────────────────────────────────────────────
  if (view === 'list') {
    return (
      <div>
        {/* Header */}
        <div className="sa-section">
          <div className="sa-section-header">
            <span className="sa-section-title">✍️ Blog Manager</span>
            <button className="sa-btn sa-btn-primary" onClick={openCreate}>+ New Post</button>
          </div>

          {/* Filters */}
          <div className="sa-form-grid" style={{ marginBottom: 16 }}>
            <div className="sa-form-group">
              <label>Filter by Status</label>
              <select value={filterStatus} onChange={e => { setFilterStatus(e.target.value); fetchPosts(1); }}>
                <option value="">All</option>
                <option value="published">Published</option>
                <option value="draft">Draft</option>
              </select>
            </div>
            <div className="sa-form-group">
              <label>Search by Title</label>
              <input
                type="text"
                placeholder="Search posts…"
                value={search}
                onChange={e => setSearch(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && fetchPosts(1)}
              />
            </div>
            <div className="sa-form-group" style={{ justifyContent: 'flex-end', paddingTop: 22 }}>
              <button className="sa-btn sa-btn-ghost" onClick={() => fetchPosts(1)}>🔍 Search</button>
            </div>
          </div>

          {/* Table */}
          {loading ? (
            <div className="sa-loading-dots"><span /><span /><span /></div>
          ) : posts.length === 0 ? (
            <div className="sa-empty">No blog posts yet. Click "+ New Post" to create one.</div>
          ) : (
            <>
              <div className="sa-table-wrap">
                <table className="sa-table">
                  <thead>
                    <tr>
                      <th>Title</th>
                      <th>Category</th>
                      <th>Status</th>
                      <th>Views</th>
                      <th>Published At</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {posts.map(post => (
                      <tr key={post._id}>
                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--sa-text)', marginBottom: 2 }}>{post.title}</div>
                          <div style={{ fontSize: 11, color: 'var(--sa-muted)' }}>{post.slug}</div>
                        </td>
                        <td style={{ fontSize: 13, color: 'var(--sa-muted)' }}>{post.category}</td>
                        <td><StatusBadge status={post.status} /></td>
                        <td style={{ fontSize: 13, color: 'var(--sa-muted)' }}>{post.viewCount ?? 0}</td>
                        <td style={{ fontSize: 12, color: 'var(--sa-muted)' }}>
                          {post.publishedAt ? new Date(post.publishedAt).toLocaleDateString() : '—'}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <button
                              className="sa-btn sa-btn-ghost"
                              style={{ padding: '4px 10px', fontSize: 12 }}
                              onClick={() => openEdit(post)}
                            >✏️ Edit</button>
                            <button
                              className="sa-btn sa-btn-ghost"
                              style={{ padding: '4px 10px', fontSize: 12 }}
                              onClick={() => handleToggleStatus(post)}
                              title={post.status === 'published' ? 'Move to Draft' : 'Publish'}
                            >
                              {post.status === 'published' ? '📥 Unpublish' : '🚀 Publish'}
                            </button>
                            <button
                              style={{ padding: '4px 10px', fontSize: 12, borderRadius: 8, border: '1px solid rgba(255,71,87,0.35)', background: 'rgba(255,71,87,0.08)', color: '#ff4757', cursor: 'pointer' }}
                              onClick={() => handleDelete(post)}
                            >🗑️</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              {pages > 1 && (
                <div className="sa-pagination">
                  <button className="sa-btn sa-btn-ghost" disabled={page === 1} onClick={() => fetchPosts(page - 1)}>← Prev</button>
                  <span>Page {page} / {pages} &nbsp;({total} posts)</span>
                  <button className="sa-btn sa-btn-ghost" disabled={page === pages} onClick={() => fetchPosts(page + 1)}>Next →</button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  // ── Render: Editor View ──────────────────────────────────────────────────────
  return (
    <div>
      <div className="sa-section">
        <div className="sa-section-header">
          <span className="sa-section-title">{editId ? '✏️ Edit Post' : '✍️ New Blog Post'}</span>
          <button className="sa-btn sa-btn-ghost" onClick={() => setView('list')}>← Back to List</button>
        </div>

        <form onSubmit={handleSave}>

          {/* ── Basic Info ───────────────────────────────────────────────────── */}
          <div style={{ marginBottom: 8, fontWeight: 700, fontSize: 13, color: 'var(--sa-accent)', textTransform: 'uppercase', letterSpacing: 1 }}>
            Basic Info
          </div>
          <div className="sa-form-grid" style={{ marginBottom: 20 }}>
            <div className="sa-form-group" style={{ gridColumn: '1 / -1' }}>
              <label>Title *</label>
              <input
                type="text"
                placeholder="Your blog post title…"
                value={form.title}
                onChange={e => handleTitleChange(e.target.value)}
                required
              />
            </div>
            <div className="sa-form-group" style={{ gridColumn: '1 / -1' }}>
              <label>Slug (auto-generated, editable)</label>
              <input
                type="text"
                placeholder="url-friendly-slug"
                value={form.slug}
                onChange={e => setField('slug', e.target.value.toLowerCase().replace(/\s+/g, '-'))}
              />
            </div>
            <div className="sa-form-group">
              <label>Author</label>
              <input type="text" value={form.author} onChange={e => setField('author', e.target.value)} />
            </div>
            <div className="sa-form-group">
              <label>Category</label>
              <select value={form.category} onChange={e => setField('category', e.target.value)}>
                {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="sa-form-group">
              <label>Status</label>
              <select value={form.status} onChange={e => setField('status', e.target.value)}>
                <option value="draft">📝 Draft</option>
                <option value="published">🚀 Published</option>
              </select>
            </div>
            <div className="sa-form-group">
              <label>Featured Image URL</label>
              <input type="url" placeholder="https://…" value={form.featuredImage} onChange={e => setField('featuredImage', e.target.value)} />
            </div>
          </div>

          {/* ── Content ─────────────────────────────────────────────────────── */}
          <div style={{ marginBottom: 8, fontWeight: 700, fontSize: 13, color: 'var(--sa-accent)', textTransform: 'uppercase', letterSpacing: 1 }}>
            Content
          </div>
          <div className="sa-form-group" style={{ marginBottom: 16 }}>
            <label>Content * <span style={{ fontWeight: 400, color: 'var(--sa-muted)', fontSize: 11 }}>(HTML or Markdown supported)</span></label>
            <textarea
              rows={14}
              placeholder="Write your blog post content here. HTML is supported."
              value={form.content}
              onChange={e => setField('content', e.target.value)}
              required
              style={{ fontFamily: 'monospace', fontSize: 13, lineHeight: 1.6 }}
            />
          </div>
          <div className="sa-form-group" style={{ marginBottom: 20 }}>
            <label>Excerpt <span style={{ fontWeight: 400, color: 'var(--sa-muted)', fontSize: 11 }}>(max 300 chars, shown in listings)</span></label>
            <textarea
              rows={3}
              placeholder="Short summary of the post…"
              value={form.excerpt}
              maxLength={300}
              onChange={e => setField('excerpt', e.target.value)}
            />
            <small style={{ color: 'var(--sa-muted)', fontSize: 11 }}>{form.excerpt.length}/300</small>
          </div>

          {/* ── SEO ─────────────────────────────────────────────────────────── */}
          <div style={{ marginBottom: 8, fontWeight: 700, fontSize: 13, color: 'var(--sa-accent)', textTransform: 'uppercase', letterSpacing: 1 }}>
            SEO Settings
          </div>
          <div className="sa-form-grid" style={{ marginBottom: 24 }}>
            <div className="sa-form-group" style={{ gridColumn: '1 / -1' }}>
              <label>Meta Title</label>
              <input type="text" placeholder="SEO page title (55–60 chars ideal)" value={form.metaTitle} onChange={e => setField('metaTitle', e.target.value)} />
            </div>
            <div className="sa-form-group" style={{ gridColumn: '1 / -1' }}>
              <label>Meta Description</label>
              <textarea rows={2} placeholder="SEO description (150–160 chars ideal)" value={form.metaDescription} onChange={e => setField('metaDescription', e.target.value)} />
            </div>
            <div className="sa-form-group">
              <label>Meta Keywords</label>
              <input type="text" placeholder="keyword1, keyword2, …" value={form.metaKeywords} onChange={e => setField('metaKeywords', e.target.value)} />
            </div>
            <div className="sa-form-group">
              <label>OG Image URL</label>
              <input type="url" placeholder="https://…" value={form.ogImage} onChange={e => setField('ogImage', e.target.value)} />
            </div>
          </div>

          {/* ── Actions ─────────────────────────────────────────────────────── */}
          <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end' }}>
            <button type="button" className="sa-btn sa-btn-ghost" onClick={() => setView('list')}>Cancel</button>
            <button type="submit" className="sa-btn sa-btn-primary" disabled={saving}>
              {saving ? 'Saving…' : (editId ? '💾 Update Post' : '🚀 Save Post')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default SABlog;
