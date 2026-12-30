// server/controllers/seoController.js
'use strict';

const fs = require('fs');
const path = require('path');
const SeoSettings = require('../models/SeoSettings');

const SEO_START_MARKER = '<!-- NOVADIAL:SEO_START -->';
const SEO_END_MARKER   = '<!-- NOVADIAL:SEO_END -->';

const DEFAULT_SEO = {
  siteTitle:       'NovaDial — AI Cloud Dialer & Outbound Voice Platform',
  siteDescription: 'NovaDial: cloud auto dialer with manual calling, bulk SMS, voicemail drop, follow-up scheduling, inbound routing, and Twilio, BulkVS, Telnyx & Plivo support.',
  siteKeywords:    'NovaDial, auto dialer, BYOC dialer, bulk SMS, voicemail drop, cloud dialer, Twilio, BulkVS, Telnyx, Plivo, outbound calling, VoiceAgent AI',
  canonicalUrl:    'https://novadial.nksny.com/',
};

function escapeHtmlAttr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Accepts either raw verification token OR full `<meta name="google-site-verification" content="..." />`.
 */
function extractGoogleVerificationToken(raw) {
  const val = String(raw || '').trim();
  if (!val) return '';
  const metaMatch = val.match(/content\s*=\s*["']([^"']+)["']/i);
  const candidate = metaMatch ? metaMatch[1] : val;
  return candidate.replace(/[^a-zA-Z0-9_-]/g, '');
}

function normalizeGaId(raw) {
  const clean = String(raw || '').trim().replace(/[^a-zA-Z0-9-]/g, '');
  if (!clean) return '';
  return /^(G|GT|AW|UA)-[A-Z0-9-]+$/i.test(clean) ? clean.toUpperCase() : clean;
}

function normalizeCanonicalUrl(raw) {
  const val = String(raw || '').trim();
  if (!val) return DEFAULT_SEO.canonicalUrl;
  try {
    const withProto = /^https?:\/\//i.test(val) ? val : `https://${val}`;
    const u = new URL(withProto);
    if (!u.pathname || u.pathname === '/') {
      return `${u.origin}/`;
    }
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return DEFAULT_SEO.canonicalUrl;
  }
}

function resolveAbsoluteOgImage(rawOgImage, canonicalUrl) {
  const val = String(rawOgImage || '').trim();
  if (!val) return '';
  if (/^https?:\/\//i.test(val)) return val;
  if (/^\/(?!\/).+/.test(val)) {
    try {
      const origin = new URL(normalizeCanonicalUrl(canonicalUrl)).origin;
      return `${origin}${val}`;
    } catch {
      return val;
    }
  }
  return '';
}

/**
 * Render clean single-source head markup (initial HTML + Google Search Console + GA4).
 */
function buildSeoHeadMarkup(settings = {}) {
  const title       = String(settings.siteTitle || '').trim() || DEFAULT_SEO.siteTitle;
  const description = String(settings.siteDescription || '').trim() || DEFAULT_SEO.siteDescription;
  const keywords    = String(settings.siteKeywords || '').trim() || DEFAULT_SEO.siteKeywords;
  const canonical   = normalizeCanonicalUrl(settings.canonicalUrl);
  const ogImage     = resolveAbsoluteOgImage(settings.ogImage, canonical);
  const gscToken    = extractGoogleVerificationToken(settings.googleSearchConsole);
  const gaId        = normalizeGaId(settings.googleAnalyticsId);
  const twitter     = String(settings.twitterHandle || '').trim();

  const lines = [
    SEO_START_MARKER,
    `    <meta name="description" content="${escapeHtmlAttr(description)}" data-static-seo="true" />`,
    `    <meta name="keywords" content="${escapeHtmlAttr(keywords)}" data-static-seo="true" />`,
    `    <meta name="robots" content="index, follow" data-static-seo="true" />`,
    `    <link rel="canonical" href="${escapeHtmlAttr(canonical)}" data-static-seo="true" />`,
    `    <meta property="og:type" content="website" data-static-seo="true" />`,
    `    <meta property="og:title" content="${escapeHtmlAttr(title)}" data-static-seo="true" />`,
    `    <meta property="og:description" content="${escapeHtmlAttr(description)}" data-static-seo="true" />`,
    `    <meta property="og:url" content="${escapeHtmlAttr(canonical)}" data-static-seo="true" />`,
  ];

  if (ogImage) {
    lines.push(`    <meta property="og:image" content="${escapeHtmlAttr(ogImage)}" data-static-seo="true" />`);
  }
  if (twitter || ogImage) {
    lines.push(`    <meta name="twitter:card" content="summary_large_image" data-static-seo="true" />`);
    if (twitter) lines.push(`    <meta name="twitter:site" content="${escapeHtmlAttr(twitter)}" data-static-seo="true" />`);
    if (ogImage) lines.push(`    <meta name="twitter:image" content="${escapeHtmlAttr(ogImage)}" data-static-seo="true" />`);
  }
  if (gscToken) {
    lines.push(`    <meta name="google-site-verification" content="${escapeHtmlAttr(gscToken)}" />`);
  }

  lines.push(`    <title>${escapeHtmlAttr(title)}</title>`);

  if (gaId && /^(G|GT|AW|UA)-[A-Z0-9-]+$/i.test(gaId)) {
    lines.push(`    <!-- Google tag (gtag.js) -->`);
    lines.push(`    <script async src="https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}"></script>`);
    lines.push(
      `    <script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(gaId)});</script>`
    );
  }

  lines.push(`    ${SEO_END_MARKER}`);
  return lines.join('\n');
}

function injectSeoBlockIntoHtml(html, settings) {
  if (!html || typeof html !== 'string') return html;
  const seoBlock = buildSeoHeadMarkup(settings);

  const markerRegex = new RegExp(
    `${SEO_START_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${SEO_END_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
    'm'
  );

  if (markerRegex.test(html)) {
    return html.replace(markerRegex, seoBlock);
  }

  // Upgrade older dist HTML builds that lack markers cleanly without leaving duplicate tags
  let cleaned = html
    .replace(/<meta[^>]+name=["'](?:description|keywords|robots|google-site-verification|twitter:[^"']+)["'][^>]*>\s*/gi, '')
    .replace(/<meta[^>]+property=["']og:[^"']+["'][^>]*>\s*/gi, '')
    .replace(/<link[^>]+rel=["']canonical["'][^>]*>\s*/gi, '')
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<!--\s*Google tag \(gtag\.js\)\s*-->\s*/gi, '')
    .replace(/<script[^>]*googletagmanager\.com\/gtag\/js[^>]*><\/script>\s*/gi, '')
    .replace(/<script[^>]*>[\s\S]*?gtag\(['"]config['"][\s\S]*?<\/script>\s*/gi, '');

  return cleaned.replace(/<\/head>/i, `    ${seoBlock}\n  </head>`);
}

function getCandidateDistHtmlPaths() {
  const candidates = [
    process.env.SEO_HTML_PATH,
    path.join(__dirname, '../../client/dist/index.html'),
    path.join(__dirname, '../client/build/index.html'),
  ].filter(Boolean);
  return [...new Set(candidates.map(p => path.resolve(p)))];
}

/**
 * Sync saved SEO metadata, Google Search Console tag, and GA4 snippet directly
 * into built HTML artifacts so search crawlers see them on initial page load.
 */
function syncSeoToHtmlFiles(settings = {}) {
  const updated = [];
  for (const filePath of getCandidateDistHtmlPaths()) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const orig = fs.readFileSync(filePath, 'utf8');
      const next = injectSeoBlockIntoHtml(orig, settings);
      if (next && next !== orig) {
        fs.writeFileSync(filePath, next, 'utf8');
      }
      updated.push(filePath);
    } catch (err) {
      console.warn(`[SEO] Unable to update built HTML (${filePath}):`, err.message);
    }
  }
  return updated;
}

// ── getSeoSettings — get singleton (upsert empty if none) ────────────────────
const getSeoSettings = async (req, res) => {
  try {
    let settings = await SeoSettings.findOne().lean();
    if (!settings) {
      const created = new SeoSettings({});
      await created.save();
      settings = created.toObject();
    }
    res.json({ settings });
  } catch (err) {
    console.error('[SEO] getSeoSettings error:', err.message);
    res.status(500).json({ message: 'Server error fetching SEO settings.' });
  }
};

// ── getPublicSeoSettings — unauthenticated public metadata for SPA routes ────
const getPublicSeoSettings = async (req, res) => {
  try {
    const settings = await SeoSettings.findOne().lean();
    const canonicalUrl = normalizeCanonicalUrl(settings?.canonicalUrl);
    res.json({
      settings: {
        siteTitle:           settings?.siteTitle || DEFAULT_SEO.siteTitle,
        siteDescription:     settings?.siteDescription || DEFAULT_SEO.siteDescription,
        siteKeywords:        settings?.siteKeywords || DEFAULT_SEO.siteKeywords,
        canonicalUrl,
        ogImage:             resolveAbsoluteOgImage(settings?.ogImage, canonicalUrl),
        googleAnalyticsId:   normalizeGaId(settings?.googleAnalyticsId),
        googleSearchConsole: extractGoogleVerificationToken(settings?.googleSearchConsole),
        twitterHandle:       settings?.twitterHandle || '',
        linkedinUrl:         settings?.linkedinUrl || '',
      },
    });
  } catch (err) {
    console.error('[SEO] getPublicSeoSettings error:', err.message);
    res.json({ settings: DEFAULT_SEO });
  }
};

// ── updateSeoSettings — superadmin only ──────────────────────────────────────
const updateSeoSettings = async (req, res) => {
  try {
    const allowedFields = [
      'siteTitle', 'siteDescription', 'siteKeywords', 'ogImage',
      'googleAnalyticsId', 'googleSearchConsole', 'robotsTxt',
      'canonicalUrl', 'twitterHandle', 'linkedinUrl',
    ];

    const updates = {};
    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        updates[field] = req.body[field];
      }
    });

    if (updates.googleSearchConsole !== undefined) {
      updates.googleSearchConsole = extractGoogleVerificationToken(updates.googleSearchConsole);
    }
    if (updates.googleAnalyticsId !== undefined) {
      updates.googleAnalyticsId = normalizeGaId(updates.googleAnalyticsId);
    }
    if (updates.canonicalUrl !== undefined && String(updates.canonicalUrl).trim()) {
      updates.canonicalUrl = normalizeCanonicalUrl(updates.canonicalUrl);
    }

    const settings = await SeoSettings.findOneAndUpdate(
      {},
      { $set: updates },
      { new: true, upsert: true, runValidators: true }
    );

    const syncedFiles = syncSeoToHtmlFiles(settings);
    res.json({
      message: syncedFiles.length
        ? 'SEO settings saved and live HTML updated!'
        : 'SEO settings saved to database!',
      syncedFiles,
      settings,
    });
  } catch (err) {
    console.error('[SEO] updateSeoSettings error:', err.message);
    res.status(500).json({ message: 'Server error updating SEO settings.' });
  }
};

// ── getRobotsTxt — public, returns text/plain ─────────────────────────────────
const getRobotsTxt = async (req, res) => {
  try {
    const settings = await SeoSettings.findOne().lean();
    const robotsTxt = settings?.robotsTxt?.trim() ||
      'User-agent: *\nAllow: /\n\nSitemap: /sitemap.xml';

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(robotsTxt);
  } catch (err) {
    console.error('[SEO] getRobotsTxt error:', err.message);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send('User-agent: *\nAllow: /');
  }
};

module.exports = {
  getSeoSettings,
  getPublicSeoSettings,
  updateSeoSettings,
  getRobotsTxt,
  syncSeoToHtmlFiles,
  injectSeoBlockIntoHtml,
  buildSeoHeadMarkup,
  extractGoogleVerificationToken,
  normalizeGaId,
  normalizeCanonicalUrl,
};
