// client/src/pages/super-admin/SASEO.jsx
import React, { useState, useEffect } from 'react';
import ImageUploadField, { isValidImageUrl, uploadSuperAdminImage } from './ImageUploadField';

// [Hydrogen 4] Original: const API = import.meta.env.VITE_BACKEND_URL || 'https://byocdialer.nksny.com';
const API = import.meta.env.VITE_BACKEND_URL || '';
const ah = () => ({
  'Content-Type': 'application/json',
  Authorization: `Bearer ${localStorage.getItem('token')}`,
});

const EMPTY = {
  siteTitle: '',
  siteDescription: '',
  siteKeywords: '',
  canonicalUrl: '',
  ogImage: '',
  googleAnalyticsId: '',
  googleSearchConsole: '',
  twitterHandle: '',
  linkedinUrl: '',
  robotsTxt: '',
};

const SASEO = ({ showAlert }) => {
  const [form, setForm] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingOg, setUploadingOg] = useState(false);

  // ── Fetch current settings ────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      try {
        const r = await fetch(`${API}/api/seo`, { headers: ah() });
        const d = await r.json();
        if (r.ok && d.settings) {
          setForm({
            siteTitle: d.settings.siteTitle || '',
            siteDescription: d.settings.siteDescription || '',
            siteKeywords: d.settings.siteKeywords || '',
            canonicalUrl: d.settings.canonicalUrl || '',
            ogImage: d.settings.ogImage || '',
            googleAnalyticsId: d.settings.googleAnalyticsId || '',
            googleSearchConsole: d.settings.googleSearchConsole || '',
            twitterHandle: d.settings.twitterHandle || '',
            linkedinUrl: d.settings.linkedinUrl || '',
            robotsTxt: d.settings.robotsTxt || 'User-agent: *\nAllow: /\n\nSitemap: /sitemap.xml',
          });
        }
      } catch {
        showAlert('error', 'Failed to load SEO settings.');
      } finally {
        setLoading(false);
      }
    })();
  }, [showAlert]);

  const setField = (field, value) => setForm(f => ({ ...f, [field]: value }));

  const handleOgImageUpload = async (file) => {
    setUploadingOg(true);
    try {
      const imageUrl = await uploadSuperAdminImage(file);
      setField('ogImage', imageUrl);
      showAlert('success', '✅ OG Image uploaded! Click Save SEO Settings to apply it.');
    } catch (err) {
      showAlert('error', err.message || 'OG Image upload failed.');
    } finally {
      setUploadingOg(false);
    }
  };

  // ── Save ──────────────────────────────────────────────────────────────────
  const handleSave = async (e) => {
    e.preventDefault();
    if (!isValidImageUrl(form.ogImage)) {
      showAlert('error', 'Default OG Image must be a valid https:// URL or uploaded image path.');
      return;
    }
    setSaving(true);
    try {
      const r = await fetch(`${API}/api/seo`, {
        method: 'PUT',
        headers: ah(),
        body: JSON.stringify(form),
      });
      const d = await r.json();
      if (r.ok) {
        if (d.settings) {
          setForm(prev => ({ ...prev, ...d.settings }));
        }
        showAlert('success', d.message || '✅ SEO settings saved successfully.');
      } else {
        showAlert('error', d.message || 'Save failed.');
      }
    } catch {
      showAlert('error', 'Network error saving SEO settings.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="sa-section">
        <div className="sa-loading-dots"><span /><span /><span /></div>
      </div>
    );
  }

  return (
    <div>
      <div className="sa-section">
        <div className="sa-section-header">
          <span className="sa-section-title">🔍 SEO Settings</span>
        </div>
        <p style={{ color: 'var(--sa-muted)', fontSize: 13, marginBottom: 24 }}>
          Global SEO configuration for the NovaDial landing page and public blog. Saving injects your meta tags, verification token, and Google Analytics (GA4) snippet into the live site HTML automatically.
        </p>

        <form onSubmit={handleSave}>

          {/* ── Site Identity ────────────────────────────────────────────────── */}
          <div style={{ marginBottom: 8, fontWeight: 700, fontSize: 13, color: 'var(--sa-accent)', textTransform: 'uppercase', letterSpacing: 1 }}>
            Site Identity
          </div>
          <div className="sa-form-grid" style={{ marginBottom: 24 }}>
            <div className="sa-form-group">
              <label>Site Title</label>
              <input
                type="text"
                // [Hydrogen 4] Original: placeholder="BYOC Dialer — Cloud Call Center Software"
                placeholder="NovaDial — Cloud Call Center Software"
                value={form.siteTitle}
                onChange={e => setField('siteTitle', e.target.value)}
              />
            </div>
            <div className="sa-form-group">
              <label>Canonical URL <span style={{ fontWeight: 400, color: 'var(--sa-muted)', fontSize: 11 }}>(base domain)</span></label>
              <input
                type="url"
                // [Hydrogen 4] Original: placeholder="https://byocdialer.nksny.com"
                placeholder="https://novadial.nksny.com"
                value={form.canonicalUrl}
                onChange={e => setField('canonicalUrl', e.target.value)}
              />
            </div>
            <div className="sa-form-group" style={{ gridColumn: '1 / -1' }}>
              <label>Site Description</label>
              <textarea
                rows={3}
                placeholder="A short description of your site for search engines (150–160 chars)…"
                value={form.siteDescription}
                onChange={e => setField('siteDescription', e.target.value)}
              />
            </div>
            <div className="sa-form-group" style={{ gridColumn: '1 / -1' }}>
              <label>Site Keywords</label>
              <input
                type="text"
                placeholder="cloud dialer, BYOC, call center software, outbound dialer…"
                value={form.siteKeywords}
                onChange={e => setField('siteKeywords', e.target.value)}
              />
            </div>
            <ImageUploadField
              label="Default OG Image (Social Share Image — Link or Upload from Device)"
              value={form.ogImage}
              onChange={(val) => setField('ogImage', val)}
              uploading={uploadingOg}
              onUploadFile={handleOgImageUpload}
              placeholder="https://…/og-image.png or upload from device (recommended 1200×630)"
              helperText="Paste any public image URL (https://…) or click Upload from Device (JPG, PNG, WebP, GIF up to 10MB — 1200×630 recommended)."
            />
          </div>

          {/* ── Google Tools ─────────────────────────────────────────────────── */}
          <div style={{ marginBottom: 8, fontWeight: 700, fontSize: 13, color: 'var(--sa-accent)', textTransform: 'uppercase', letterSpacing: 1 }}>
            Google Tools
          </div>
          <div className="sa-form-grid" style={{ marginBottom: 24 }}>
            <div className="sa-form-group">
              <label>Google Analytics ID <span style={{ fontWeight: 400, color: 'var(--sa-muted)', fontSize: 11 }}>(GA4: G-XXXXXXXXXX)</span></label>
              <input
                type="text"
                placeholder="G-XXXXXXXXXX"
                value={form.googleAnalyticsId}
                onChange={e => setField('googleAnalyticsId', e.target.value)}
              />
            </div>
            <div className="sa-form-group">
              <label>Google Search Console <span style={{ fontWeight: 400, color: 'var(--sa-muted)', fontSize: 11 }}>(token or full &lt;meta&gt; tag)</span></label>
              <input
                type="text"
                placeholder="xdAvsNzEhTLnIIBSo0ibBoAY69h9XNQlweODbrTH3Ew"
                value={form.googleSearchConsole}
                onChange={e => setField('googleSearchConsole', e.target.value)}
              />
            </div>
          </div>

          {/* ── Social ───────────────────────────────────────────────────────── */}
          <div style={{ marginBottom: 8, fontWeight: 700, fontSize: 13, color: 'var(--sa-accent)', textTransform: 'uppercase', letterSpacing: 1 }}>
            Social Profiles
          </div>
          <div className="sa-form-grid" style={{ marginBottom: 24 }}>
            <div className="sa-form-group">
              <label>Twitter Handle</label>
              <input
                type="text"
                // [Hydrogen 4] Original: placeholder="@byocdialer"
                placeholder="@novadial"
                value={form.twitterHandle}
                onChange={e => setField('twitterHandle', e.target.value)}
              />
            </div>
            <div className="sa-form-group">
              <label>LinkedIn URL</label>
              <input
                type="url"
                placeholder="https://linkedin.com/company/…"
                value={form.linkedinUrl}
                onChange={e => setField('linkedinUrl', e.target.value)}
              />
            </div>
          </div>

          {/* ── Robots.txt ───────────────────────────────────────────────────── */}
          <div style={{ marginBottom: 8, fontWeight: 700, fontSize: 13, color: 'var(--sa-accent)', textTransform: 'uppercase', letterSpacing: 1 }}>
            Robots.txt
          </div>
          <div className="sa-form-group" style={{ marginBottom: 28 }}>
            <label>robots.txt content <span style={{ fontWeight: 400, color: 'var(--sa-muted)', fontSize: 11 }}>(served at /robots.txt)</span></label>
            <textarea
              rows={8}
              value={form.robotsTxt}
              onChange={e => setField('robotsTxt', e.target.value)}
              style={{ fontFamily: 'monospace', fontSize: 13, lineHeight: 1.7 }}
              placeholder={'User-agent: *\nAllow: /\n\nSitemap: https://yourdomain.com/sitemap.xml'}
            />
          </div>

          {/* ── Save Button ──────────────────────────────────────────────────── */}
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="sa-btn sa-btn-primary" disabled={saving}>
              {saving ? 'Saving…' : '💾 Save SEO Settings'}
            </button>
          </div>

        </form>
      </div>
    </div>
  );
};

export default SASEO;
