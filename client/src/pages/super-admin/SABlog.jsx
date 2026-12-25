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

const MAX_IMAGE_MB = 10;
const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];

function isValidImageUrl(val) {
  if (!val) return true;
  const trimmed = val.trim();
  return /^https?:\/\/.+/i.test(trimmed) || /^\/(?!\/).+/.test(trimmed);
}

/**
 * Reusable Blog Image control supporting BOTH pasting an external URL and uploading from device.
 */
function BlogImageField({
  label,
  value,
  onChange,
  uploading,
  onUploadFile,
  helperAction,
  placeholder = 'https://… or upload from device',
}) {
  const inputRef = React.useRef(null);
  const [previewBroken, setPreviewBroken] = React.useState(false);

  React.useEffect(() => {
    setPreviewBroken(false);
  }, [value]);

  return (
    <div className="sa-form-group" style={{ gridColumn: '1 / -1' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <label style={{ margin: 0 }}>{label}</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {helperAction}
          {value && (
            <button
              type="button"
              className="sa-btn sa-btn-ghost"
              style={{ padding: '4px 10px', fontSize: 11 }}
              onClick={() => onChange('')}
            >
              ✕ Remove
            </button>
          )}
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) await onUploadFile(file);
            }}
          />
          <button
            type="button"
            className="sa-btn sa-btn-ghost"
            style={{ padding: '5px 12px', fontSize: 12, borderColor: 'rgba(108,99,255,0.45)', color: '#c4b5fd' }}
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
          >
            {uploading ? '⏳ Uploading…' : '📁 Upload from Device'}
          </button>
        </div>
      </div>
      <input
        type="text"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <small style={{ color: 'var(--sa-muted)', fontSize: 11 }}>
        Paste any external image link (https://…) or click Upload from Device (JPG, PNG, WebP, GIF up to {MAX_IMAGE_MB}MB).
      </small>
      {value && (
        <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 12 }}>
          {previewBroken ? (
            <span style={{ fontSize: 12, color: 'var(--sa-warning)' }}>
              ⚠️ Preview could not load — verify the image URL is publicly accessible.
            </span>
          ) : (
            <img
              src={value}
              alt={`${label} preview`}
              onError={() => setPreviewBroken(true)}
              style={{
                width: 140,
                height: 80,
                objectFit: 'cover',
                borderRadius: 8,
                border: '1px solid var(--sa-border)',
                background: 'rgba(255,255,255,0.03)',
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

const SABlog = ({ showAlert }) => {
  const [view, setView] = useState('list'); // 'list' | 'editor'
  const [posts, setPosts] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingTarget, setUploadingTarget] = useState(''); // 'featuredImage' | 'ogImage' | 'content' | ''
  const [editId, setEditId] = useState(null); // null = create mode
  const [form, setForm] = useState(EMPTY_FORM);
  const [filterStatus, setFilterStatus] = useState('');
  const [search, setSearch] = useState('');
  const contentTextareaRef = React.useRef(null);
  const inlineImageInputRef = React.useRef(null);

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

  const uploadImageToServer = async (file) => {
    if (!ACCEPTED_IMAGE_TYPES.includes((file.type || '').toLowerCase())) {
      throw new Error('Only JPG, PNG, WebP, or GIF images are allowed.');
    }
    if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
      throw new Error(`Image size must be ${MAX_IMAGE_MB}MB or smaller.`);
    }
    const fd = new FormData();
    fd.append('image', file);
    const r = await fetch(`${API}/api/upload/image`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
      body: fd,
    });
    const d = await r.json();
    if (!r.ok) {
      throw new Error(d.message || 'Image upload failed.');
    }
    return d.url || d.relativeUrl;
  };

  const handleFieldImageUpload = async (targetField, file) => {
    setUploadingTarget(targetField);
    try {
      const imageUrl = await uploadImageToServer(file);
      setForm(f => {
        const next = { ...f, [targetField]: imageUrl };
        if (targetField === 'featuredImage' && !f.ogImage) {
          next.ogImage = imageUrl;
        }
        return next;
      });
      showAlert('success', 'Image uploaded and attached.');
    } catch (err) {
      showAlert('error', err.message || 'Upload failed.');
    } finally {
      setUploadingTarget('');
    }
  };

  const insertHtmlImageIntoContent = (imageUrl, alt = 'Blog image') => {
    const snippet = `\n<img src="${imageUrl}" alt="${alt.replace(/"/g, '&quot;')}" style="max-width:100%;border-radius:10px;margin:16px 0;" />\n`;
    const el = contentTextareaRef.current;
    if (el && typeof el.selectionStart === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd ?? start;
      setForm(f => ({
        ...f,
        content: f.content.slice(0, start) + snippet + f.content.slice(end),
      }));
    } else {
      setForm(f => ({ ...f, content: `${f.content}${snippet}` }));
    }
  };

  const handleInlineContentUpload = async (file) => {
    setUploadingTarget('content');
    try {
      const imageUrl = await uploadImageToServer(file);
      const baseAlt = (file.name || 'Article image').replace(/\.[^.]+$/, '');
      insertHtmlImageIntoContent(imageUrl, baseAlt);
      showAlert('success', 'Image uploaded and inserted into article content.');
    } catch (err) {
      showAlert('error', err.message || 'Inline image upload failed.');
    } finally {
      setUploadingTarget('');
    }
  };

  const handleInsertImageLink = () => {
    const link = window.prompt('Paste the external image URL (https://…):');
    if (!link) return;
    if (!isValidImageUrl(link)) {
      showAlert('error', 'Please enter a valid http:// or https:// image URL.');
      return;
    }
    insertHtmlImageIntoContent(link.trim(), form.title || 'Article image');
  };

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
    if (form.featuredImage && !isValidImageUrl(form.featuredImage)) {
      showAlert('error', 'Featured Image must start with https://, http://, or /');
      return;
    }
    if (form.ogImage && !isValidImageUrl(form.ogImage)) {
      showAlert('error', 'OG Image must start with https://, http://, or /');
      return;
    }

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
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            {post.featuredImage && (
                              <img
                                src={post.featuredImage}
                                alt={post.title}
                                style={{ width: 44, height: 32, objectFit: 'cover', borderRadius: 6, flexShrink: 0, border: '1px solid var(--sa-border)' }}
                              />
                            )}
                            <div>
                              <div style={{ fontWeight: 600, color: 'var(--sa-text)', marginBottom: 2 }}>{post.title}</div>
                              <div style={{ fontSize: 11, color: 'var(--sa-muted)' }}>/blog/{post.slug}</div>
                            </div>
                          </div>
                        </td>
                        <td style={{ fontSize: 13, color: 'var(--sa-muted)' }}>{post.category}</td>
                        <td><StatusBadge status={post.status} /></td>
                        <td style={{ fontSize: 13, color: 'var(--sa-muted)' }}>{post.viewCount ?? 0}</td>
                        <td style={{ fontSize: 12, color: 'var(--sa-muted)' }}>
                          {post.publishedAt ? new Date(post.publishedAt).toLocaleDateString() : '—'}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            {post.status === 'published' && (
                              <a
                                href={`/blog/${post.slug}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="sa-btn sa-btn-ghost"
                                style={{ padding: '4px 10px', fontSize: 12, textDecoration: 'none' }}
                              >🔗 View</a>
                            )}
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

        <form onSubmit={handleSave} style={{ padding: 24 }}>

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
            <BlogImageField
              label="Featured Image (Link or Upload from Device)"
              value={form.featuredImage}
              onChange={(val) => setField('featuredImage', val)}
              uploading={uploadingTarget === 'featuredImage'}
              onUploadFile={(file) => handleFieldImageUpload('featuredImage', file)}
            />
          </div>

          {/* ── Content ─────────────────────────────────────────────────────── */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
            <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--sa-accent)', textTransform: 'uppercase', letterSpacing: 1 }}>
              Content
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                ref={inlineImageInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                style={{ display: 'none' }}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) await handleInlineContentUpload(file);
                }}
              />
              <button
                type="button"
                className="sa-btn sa-btn-ghost"
                style={{ padding: '4px 10px', fontSize: 12 }}
                disabled={uploadingTarget === 'content'}
                onClick={() => inlineImageInputRef.current?.click()}
              >
                {uploadingTarget === 'content' ? '⏳ Uploading…' : '📷 Insert Image from Device'}
              </button>
              <button
                type="button"
                className="sa-btn sa-btn-ghost"
                style={{ padding: '4px 10px', fontSize: 12 }}
                onClick={handleInsertImageLink}
              >
                🔗 Insert Image Link
              </button>
            </div>
          </div>
          <div className="sa-form-group" style={{ marginBottom: 16 }}>
            <label>Content * <span style={{ fontWeight: 400, color: 'var(--sa-muted)', fontSize: 11 }}>(HTML or Markdown supported)</span></label>
            <textarea
              ref={contentTextareaRef}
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
            <div className="sa-form-group" style={{ gridColumn: '1 / -1' }}>
              <label>Meta Keywords</label>
              <input type="text" placeholder="keyword1, keyword2, …" value={form.metaKeywords} onChange={e => setField('metaKeywords', e.target.value)} />
            </div>
            <BlogImageField
              label="OG Image (Social Share Thumbnail — Link or Upload)"
              value={form.ogImage}
              onChange={(val) => setField('ogImage', val)}
              uploading={uploadingTarget === 'ogImage'}
              onUploadFile={(file) => handleFieldImageUpload('ogImage', file)}
              helperAction={
                form.featuredImage && form.ogImage !== form.featuredImage ? (
                  <button
                    type="button"
                    className="sa-btn sa-btn-ghost"
                    style={{ padding: '4px 10px', fontSize: 11 }}
                    onClick={() => setField('ogImage', form.featuredImage)}
                  >
                    Use Featured Image
                  </button>
                ) : null
              }
            />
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
