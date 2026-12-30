// client/src/pages/BlogPage.jsx
import React, { useState, useEffect, useMemo } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import {
  normalizeCanonicalRoot,
  removeStaticSeoTags,
  injectGa4Runtime,
  syncVerificationMetaRuntime,
} from '../utils/seoRuntime';
import './LandingPage.css';

const API = import.meta.env.VITE_BACKEND_URL || '';
const APP_URL = import.meta.env.VITE_APP_URL || (typeof window !== 'undefined' ? window.location.host : 'novadial.nksny.com');
const CATEGORIES = ['All', 'Product', 'Industry', 'Tutorial', 'News', 'Tips'];

const isSafeUrl = (raw) => {
  if (!raw) return false;
  const val = String(raw).trim();
  if (/^(\/(?!\/)|#)/.test(val)) return true;
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
};

const escapeHtml = (str) =>
  String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * Convert simple Markdown (when content has no HTML tags) into clean HTML.
 */
function markdownToHtml(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let inList = false;

  const formatInline = (text) => {
    let s = escapeHtml(text);
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) =>
      isSafeUrl(url) ? `<img src="${escapeHtml(url)}" alt="${alt}" />` : ''
    );
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) =>
      isSafeUrl(url)
        ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`
        : label
    );
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    return s;
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const bulletMatch = line.match(/^\s*[-*]\s+(.+)/);
    if (bulletMatch) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${formatInline(bulletMatch[1])}</li>`);
      continue;
    }
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
    if (!line.trim()) continue;
    if (line.startsWith('### ')) out.push(`<h3>${formatInline(line.slice(4))}</h3>`);
    else if (line.startsWith('## ')) out.push(`<h2>${formatInline(line.slice(3))}</h2>`);
    else if (line.startsWith('# ')) out.push(`<h1>${formatInline(line.slice(2))}</h1>`);
    else if (line.startsWith('> ')) out.push(`<blockquote>${formatInline(line.slice(2))}</blockquote>`);
    else out.push(`<p>${formatInline(line)}</p>`);
  }

  if (inList) out.push('</ul>');
  return out.join('\n');
}

/**
 * Sanitize article HTML via DOMParser so scripts, event handlers, and unsafe URLs never execute.
 */
function renderSafeArticleHtml(rawContent) {
  const str = String(rawContent || '').trim();
  if (!str) return '';
  const hasHtmlTags = /<[a-z][\s\S]*>/i.test(str);
  const candidate = hasHtmlTags ? str : markdownToHtml(str);

  if (typeof DOMParser === 'undefined') {
    return candidate.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '');
  }

  const doc = new DOMParser().parseFromString(candidate, 'text/html');
  const blockedTags = ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'meta', 'link', 'base'];
  blockedTags.forEach((tag) => {
    doc.querySelectorAll(tag).forEach((el) => el.remove());
  });

  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc') {
        el.removeAttribute(attr.name);
        continue;
      }
      if ((name === 'href' || name === 'src') && !isSafeUrl(attr.value)) {
        el.removeAttribute(attr.name);
      }
      if (name === 'style' && /expression|javascript:|url\s*\(/i.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
    if (el.tagName.toLowerCase() === 'a' && el.getAttribute('target') === '_blank') {
      el.setAttribute('rel', 'noopener noreferrer');
    }
  });

  return doc.body.innerHTML;
}

function PublicNavbar() {
  return (
    <nav className="lp-nav" aria-label="Main navigation">
      <div className="lp-nav-inner">
        <Link to="/" className="lp-nav-brand" aria-label="NovaDial home">
          Nova<span className="brand-dot">Dial</span>
        </Link>
        <ul className="lp-nav-links">
          <li><Link to="/home#services">Services</Link></li>
          <li><Link to="/blog">Blog</Link></li>
          <li><Link to="/home#pricing">Pricing</Link></li>
          <li><Link to="/home#enquiry">Contact</Link></li>
        </ul>
        <div className="lp-nav-cta">
          <Link to="/home#enquiry" className="lp-btn lp-btn-ghost">Get Demo</Link>
          <Link to="/auth-login" className="lp-btn lp-btn-primary">Log In →</Link>
        </div>
      </div>
    </nav>
  );
}

function PublicFooter() {
  return (
    <footer className="lp-footer" aria-label="Site footer">
      <div className="lp-footer-inner">
        <div className="lp-footer-top">
          <div className="lp-footer-brand">
            <div className="logo">Nova<span className="dot">Dial</span></div>
            <p>
              Cloud-based auto dialer with bulk SMS, voicemail drop, AI voice agents, and follow-up scheduling. Supports Twilio, BulkVS, Telnyx, and Plivo.
            </p>
          </div>
          <nav className="lp-footer-col" aria-label="Product links">
            <h4>Product</h4>
            <ul>
              <li><Link to="/">Home</Link></li>
              <li><Link to="/blog">Blog</Link></li>
              <li><Link to="/home#pricing">Pricing</Link></li>
              <li><Link to="/auth-login">Log In</Link></li>
            </ul>
          </nav>
          <nav className="lp-footer-col" aria-label="Company links">
            <h4>Company</h4>
            <ul>
              <li><Link to="/home#enquiry">Contact Us</Link></li>
              <li><Link to="/home#enquiry">Request Demo</Link></li>
            </ul>
          </nav>
          <nav className="lp-footer-col" aria-label="Legal links">
            <h4>Legal</h4>
            <ul>
              <li><Link to="/pages/terms-policy">Terms of Service</Link></li>
              <li><Link to="/pages/terms-policy">Privacy Policy</Link></li>
            </ul>
          </nav>
        </div>
        <div className="lp-footer-bottom">
          <span>© {new Date().getFullYear()} NovaDial. All rights reserved.</span>
          <span>Powered by Twilio · BulkVS · Telnyx · Plivo</span>
        </div>
      </div>
    </footer>
  );
}

const BlogPage = () => {
  const { slug } = useParams();
  const [seo, setSeo] = useState(null);

  useEffect(() => {
    removeStaticSeoTags();
    fetch(`${API}/api/public/seo`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        const s = d?.settings;
        if (s) {
          setSeo(s);
          injectGa4Runtime(s.googleAnalyticsId);
          syncVerificationMetaRuntime(s.googleSearchConsole);
        }
      })
      .catch(() => {});
  }, []);

  const canonicalRoot = normalizeCanonicalRoot(seo?.canonicalUrl, APP_URL).replace(/\/+$/, '');

  // Single article state
  const [post, setPost] = useState(null);
  const [related, setRelated] = useState([]);
  const [notFound, setNotFound] = useState(false);

  // Listing state
  const [posts, setPosts] = useState([]);
  const [category, setCategory] = useState('All');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [slug, page, category]);

  // Fetch single post when slug exists
  useEffect(() => {
    if (!slug) return;
    let active = true;
    (async () => {
      setLoading(true);
      setNotFound(false);
      setPost(null);
      try {
        const [postRes, listRes] = await Promise.all([
          fetch(`${API}/api/public/blog/${encodeURIComponent(slug)}`),
          fetch(`${API}/api/public/blog?limit=4`),
        ]);
        if (!active) return;
        if (postRes.ok) {
          const d = await postRes.json();
          setPost(d.post || null);
          if (!d.post) setNotFound(true);
        } else {
          setNotFound(true);
        }
        if (listRes.ok) {
          const ld = await listRes.json();
          setRelated((ld.posts || []).filter((p) => p.slug !== slug).slice(0, 3));
        }
      } catch {
        if (active) setNotFound(true);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [slug]);

  // Fetch blog listing when /blog
  useEffect(() => {
    if (slug) return;
    let active = true;
    (async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ page: String(page), limit: '9' });
        if (category !== 'All') params.set('category', category);
        const r = await fetch(`${API}/api/public/blog?${params.toString()}`);
        if (!active) return;
        if (r.ok) {
          const d = await r.json();
          setPosts(d.posts || []);
          setPages(d.pages || 1);
        }
      } catch {
        // silent
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [slug, page, category]);

  const sanitizedBody = useMemo(
    () => (post?.content ? renderSafeArticleHtml(post.content) : ''),
    [post?.content]
  );

  // ── Article Detail View (/blog/:slug) ────────────────────────────────────────
  if (slug) {
    const shareImg = isSafeUrl(post?.ogImage)
      ? post.ogImage
      : isSafeUrl(post?.featuredImage)
        ? post.featuredImage
        : '';

    const articleSchema = post ? {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: post.metaTitle || post.title,
      description: post.metaDescription || post.excerpt || '',
      image: shareImg || undefined,
      author: { '@type': 'Person', name: post.author || 'BYOC Dialer Team' },
      datePublished: post.publishedAt || post.createdAt,
      mainEntityOfPage: `https://${APP_URL}/blog/${post.slug}`,
    } : null;

    return (
      <>
        <Helmet>
          <title>{post ? `${post.metaTitle || post.title} — NovaDial Blog` : 'Article — NovaDial Blog'}</title>
          {post && <meta name="description" content={post.metaDescription || post.excerpt || post.title} />}
          {post?.metaKeywords && <meta name="keywords" content={post.metaKeywords} />}
          {post && <link rel="canonical" href={`${canonicalRoot}/blog/${post.slug}`} />}
          {post && <meta property="og:type" content="article" />}
          {post && <meta property="og:title" content={post.metaTitle || post.title} />}
          {post && <meta property="og:description" content={post.metaDescription || post.excerpt || ''} />}
          {post && <meta property="og:url" content={`${canonicalRoot}/blog/${post.slug}`} />}
          {shareImg && <meta property="og:image" content={shareImg} />}
          {articleSchema && <script type="application/ld+json">{JSON.stringify(articleSchema)}</script>}
        </Helmet>

        <PublicNavbar />

        {loading ? (
          <div className="lp-article-wrap" style={{ textAlign: 'center', padding: '96px 24px', color: 'var(--c-muted)' }}>
            Loading article…
          </div>
        ) : notFound || !post ? (
          <div className="lp-article-wrap" style={{ textAlign: 'center', padding: '96px 24px' }}>
            <h1 style={{ fontSize: 30, fontWeight: 800, color: 'var(--c-navy)', marginBottom: 12 }}>Article Not Found</h1>
            <p style={{ color: 'var(--c-muted)', marginBottom: 24 }}>
              This post may have been moved or is not published yet.
            </p>
            <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
              <Link to="/blog" className="lp-btn lp-btn-primary">← Browse All Articles</Link>
              <Link to="/home" className="lp-btn lp-btn-ghost">Back to Home</Link>
            </div>
          </div>
        ) : (
          <>
            <header className="lp-blog-hero">
              <div className="lp-blog-hero-inner">
                <div className="lp-blog-breadcrumb">
                  <Link to="/home">Home</Link>
                  <span>/</span>
                  <Link to="/blog">Blog</Link>
                  <span>/</span>
                  <span>{post.category}</span>
                </div>
                <div>
                  <span className="lp-blog-cat" style={{ marginBottom: 12 }}>{post.category}</span>
                </div>
                <h1 className="lp-article-title">{post.title}</h1>
                <div className="lp-article-meta">
                  <span>By <strong style={{ color: '#fff' }}>{post.author || 'BYOC Dialer Team'}</strong></span>
                  <span>·</span>
                  <span>{new Date(post.publishedAt || post.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}</span>
                  <span>·</span>
                  <span>{post.readTime || 1} min read</span>
                  {typeof post.viewCount === 'number' && (
                    <>
                      <span>·</span>
                      <span>{post.viewCount.toLocaleString()} views</span>
                    </>
                  )}
                </div>
              </div>
            </header>

            <main className="lp-article-wrap">
              {isSafeUrl(post.featuredImage) && (
                <img
                  src={post.featuredImage}
                  alt={post.title}
                  className="lp-article-cover"
                />
              )}

              {post.excerpt && (
                <p className="lp-article-excerpt">{post.excerpt}</p>
              )}

              <article
                className="lp-article-body"
                dangerouslySetInnerHTML={{ __html: sanitizedBody }}
              />

              {Array.isArray(post.tags) && post.tags.length > 0 && (
                <div className="lp-article-tags">
                  {post.tags.map((tag, i) => (
                    <span key={i} className="lp-article-tag">#{tag}</span>
                  ))}
                </div>
              )}

              <div style={{ marginTop: 40, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                <Link to="/blog" className="lp-btn lp-btn-ghost">← All Blog Posts</Link>
                <Link to="/home#enquiry" className="lp-btn lp-btn-primary">Book a Demo →</Link>
              </div>
            </main>

            {related.length > 0 && (
              <section className="lp-section lp-section-alt">
                <div className="lp-section-inner">
                  <div className="lp-section-hd center">
                    <h2 className="lp-section-title" style={{ fontSize: 26 }}>More from the Blog</h2>
                  </div>
                  <div className="lp-blog-grid">
                    {related.map((rPost) => (
                      <div key={rPost._id} className="lp-blog-card">
                        {isSafeUrl(rPost.featuredImage) ? (
                          <Link to={`/blog/${rPost.slug}`}>
                            <img src={rPost.featuredImage} alt={rPost.title} className="lp-blog-card-img" style={{ width: '100%', height: 180, objectFit: 'cover', display: 'block' }} />
                          </Link>
                        ) : (
                          <div className="lp-blog-card-img" />
                        )}
                        <div className="lp-blog-card-body">
                          <span className="lp-blog-cat">{rPost.category}</span>
                          <div className="lp-blog-title">{rPost.title}</div>
                          <div className="lp-blog-meta">
                            <span>{rPost.author}</span>
                            <span>·</span>
                            <span>{rPost.readTime || 1} min read</span>
                          </div>
                          <Link to={`/blog/${rPost.slug}`} className="lp-blog-link">Read More →</Link>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}
          </>
        )}

        <PublicFooter />
      </>
    );
  }

  // ── Blog Index View (/blog) ──────────────────────────────────────────────────
  return (
    <>
      <Helmet>
        <title>NovaDial Blog — Tips, Product Updates &amp; Dialer Insights</title>
        <meta name="description" content="Explore outbound calling tips, AI voice agent strategies, SMS compliance guides, and NovaDial product updates." />
        <link rel="canonical" href={`${canonicalRoot}/blog`} />
        <meta property="og:type" content="website" />
        <meta property="og:title" content="NovaDial Blog — Tips, Product Updates &amp; Dialer Insights" />
        <meta property="og:description" content="Explore outbound calling tips, AI voice agent strategies, SMS compliance guides, and NovaDial product updates." />
        <meta property="og:url" content={`${canonicalRoot}/blog`} />
      </Helmet>

      <PublicNavbar />

      <header className="lp-blog-hero">
        <div className="lp-blog-hero-inner" style={{ textAlign: 'center' }}>
          <div className="lp-blog-breadcrumb" style={{ justifyContent: 'center' }}>
            <Link to="/home">Home</Link>
            <span>/</span>
            <span>Blog</span>
          </div>
          <h1 className="lp-article-title">Resources &amp; Insights</h1>
          <p style={{ color: '#cbd5e1', maxWidth: 620, margin: '0 auto', fontSize: 16 }}>
            Tutorials, telephony updates, and AI outreach playbooks for modern dialing teams.
          </p>
        </div>
      </header>

      <main className="lp-section">
        <div className="lp-section-inner">
          <div className="lp-blog-cats">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`lp-blog-cat-pill ${category === cat ? 'active' : ''}`}
                onClick={() => { setCategory(cat); setPage(1); }}
              >
                {cat}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="lp-blog-placeholder">Loading articles…</div>
          ) : posts.length === 0 ? (
            <div className="lp-blog-placeholder">
              No published blog posts found{category !== 'All' ? ` in ${category}` : ''} yet.
            </div>
          ) : (
            <>
              <div className="lp-blog-grid">
                {posts.map((item) => (
                  <div key={item._id} className="lp-blog-card">
                    {isSafeUrl(item.featuredImage) ? (
                      <Link to={`/blog/${item.slug}`}>
                        <img
                          src={item.featuredImage}
                          alt={item.title}
                          className="lp-blog-card-img"
                          style={{ width: '100%', height: 180, objectFit: 'cover', display: 'block' }}
                        />
                      </Link>
                    ) : (
                      <div className="lp-blog-card-img" />
                    )}
                    <div className="lp-blog-card-body">
                      <span className="lp-blog-cat">{item.category}</span>
                      <div className="lp-blog-title">{item.title}</div>
                      {item.excerpt && (
                        <p className="lp-blog-excerpt">
                          {item.excerpt.slice(0, 130) + (item.excerpt.length > 130 ? '…' : '')}
                        </p>
                      )}
                      <div className="lp-blog-meta">
                        <span>{item.author}</span>
                        <span>·</span>
                        <span>{item.readTime || 1} min read</span>
                      </div>
                      <Link to={`/blog/${item.slug}`} className="lp-blog-link">Read More →</Link>
                    </div>
                  </div>
                ))}
              </div>

              {pages > 1 && (
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 12, marginTop: 36 }}>
                  <button
                    type="button"
                    className="lp-btn lp-btn-ghost"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    ← Previous
                  </button>
                  <span style={{ fontSize: 13, color: 'var(--c-muted)' }}>Page {page} of {pages}</span>
                  <button
                    type="button"
                    className="lp-btn lp-btn-ghost"
                    disabled={page >= pages}
                    onClick={() => setPage((p) => Math.min(pages, p + 1))}
                  >
                    Next →
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </main>

      <PublicFooter />
    </>
  );
};

export default BlogPage;
