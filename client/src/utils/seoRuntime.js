// client/src/utils/seoRuntime.js
// Keeps rendered DOM free of duplicate static SEO tags when react-helmet-async mounts,
// and ensures GA4 / verification tags stay active when navigated inside the SPA.

export function normalizeCanonicalRoot(rawUrl, fallbackHost = 'novadial.nksny.com') {
  const fallback = `https://${String(fallbackHost || 'novadial.nksny.com').replace(/^https?:\/\//i, '').replace(/\/+$/, '')}/`;
  const val = String(rawUrl || '').trim();
  if (!val) return fallback;
  try {
    const withProto = /^https?:\/\//i.test(val) ? val : `https://${val}`;
    const u = new URL(withProto);
    if (!u.pathname || u.pathname === '/') {
      return `${u.origin}/`;
    }
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return fallback;
  }
}

export function extractGoogleToken(raw) {
  const val = String(raw || '').trim();
  if (!val) return '';
  const match = val.match(/content\s*=\s*["']([^"']+)["']/i);
  const candidate = match ? match[1] : val;
  return candidate.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function removeStaticSeoTags() {
  if (typeof document === 'undefined') return;
  const nodes = document.head.querySelectorAll('[data-static-seo="true"]');
  nodes.forEach((n) => {
    try { n.parentNode?.removeChild(n); } catch {}
  });
}

export function injectGa4Runtime(rawId) {
  if (typeof document === 'undefined') return;
  const gaId = String(rawId || '').trim().replace(/[^a-zA-Z0-9-]/g, '');
  if (!/^(G|GT|AW|UA)-[A-Z0-9-]+$/i.test(gaId)) return;

  const existing = document.head.querySelector(`script[src*="googletagmanager.com/gtag/js?id=${gaId}"]`);
  if (existing) return;

  const s1 = document.createElement('script');
  s1.async = true;
  s1.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`;
  s1.setAttribute('data-novadial-ga', gaId);
  document.head.appendChild(s1);

  const s2 = document.createElement('script');
  s2.setAttribute('data-novadial-ga', `${gaId}-init`);
  s2.text = `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(gaId)});`;
  document.head.appendChild(s2);
}

export function syncVerificationMetaRuntime(rawToken) {
  if (typeof document === 'undefined') return;
  const token = extractGoogleToken(rawToken);
  if (!token) return;
  let tag = document.head.querySelector('meta[name="google-site-verification"]');
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute('name', 'google-site-verification');
    tag.setAttribute('content', token);
    document.head.appendChild(tag);
  }
}
