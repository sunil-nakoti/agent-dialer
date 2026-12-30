// client/src/pages/LandingPage.jsx
// NovaDial — Professional SaaS Landing Page
import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import {
  normalizeCanonicalRoot,
  removeStaticSeoTags,
  injectGa4Runtime,
  syncVerificationMetaRuntime,
} from '../utils/seoRuntime';
import './LandingPage.css';

// [Hydrogen 4] Default to relative API path & current domain / novadial.nksny.com (removed old byocdialer.nksny.com fallback)
// Original:
// const API     = import.meta.env.VITE_BACKEND_URL || 'https://byocdialer.nksny.com';
// const APP_URL = import.meta.env.VITE_APP_URL     || 'byocdialer.nksny.com';
const API     = import.meta.env.VITE_BACKEND_URL || '';
const APP_URL = import.meta.env.VITE_APP_URL     || (typeof window !== 'undefined' ? window.location.host : 'novadial.nksny.com');

// ── Static Plans ──────────────────────────────────────────────────────────────
const FALLBACK_PLANS = [
  {
    tier: 'starter', label: 'Starter', price: 29, featured: false,
    tagline: 'For small teams getting started with outbound calling.',
    features: [
      { text: '5 Agent seats',              included: true  },
      { text: '3 Active campaigns',         included: true  },
      { text: 'Auto & manual dialing',      included: true  },
      { text: 'Twilio & BulkVS support',    included: true  },
      { text: 'Call logs & analytics',      included: true  },
      { text: 'DNC compliance tools',       included: true  },
      { text: 'Follow-up scheduler',        included: false },
      { text: 'Bulk SMS campaigns',         included: false },
      { text: 'Telnyx provider',            included: false },
      { text: 'Voicemail drop',             included: false },
    ],
  },
  {
    tier: 'professional', label: 'Professional', price: 79, featured: true,
    tagline: 'For high-velocity teams that need every tool in one place.',
    features: [
      { text: '25 Agent seats',             included: true  },
      { text: '15 Active campaigns',        included: true  },
      { text: 'Auto & manual dialing',      included: true  },
      { text: 'All 4 carriers (incl. Telnyx & Plivo)', included: true },
      { text: 'Follow-up scheduler',        included: true  },
      { text: 'Bulk SMS campaigns',         included: true  },
      { text: 'Voicemail drop',             included: true  },
      { text: 'SMS inbox',                  included: true  },
      { text: 'Inbound call routing',       included: true  },
      { text: 'Advanced analytics',         included: true  },
    ],
  },
  {
    tier: 'enterprise', label: 'Enterprise', price: 199, featured: false,
    tagline: 'Unlimited scale, full white-label, and dedicated support.',
    features: [
      { text: 'Unlimited agents',           included: true  },
      { text: 'Unlimited campaigns',        included: true  },
      { text: 'All telephony providers',    included: true  },
      { text: 'Bulk SMS & MMS campaigns',   included: true  },
      { text: 'Voicemail drop (all agents)',included: true  },
      { text: 'Inbound + outbound routing', included: true  },
      { text: 'Custom analytics & reports', included: true  },
      { text: 'White-label portal',         included: true  },
      { text: 'Dedicated onboarding & SLA', included: true  },
      { text: 'API access',                 included: true  },
    ],
  },
];

// ── All Services ──────────────────────────────────────────────────────────────
const SERVICES = [
  {
    icon: '🚀', bg: 'or', badge: 'core',
    title: 'Auto Dialer Campaigns',
    desc: 'Launch multi-agent outbound campaigns with intelligent call routing. Set calls-per-minute per agent, assign campaigns, and watch your connect rate climb — all from one dashboard.',
  },
  {
    icon: '📞', bg: 'gr', badge: 'new',
    title: 'Manual Dialer',
    desc: 'Give agents the power to dial any number instantly. Every manual call is logged automatically with a "Manual Dial" tag — fully tracked and auditable, no extra setup.',
  },
  {
    icon: '📅', bg: 'pu', badge: 'new',
    title: 'Follow-Up Scheduler',
    desc: 'Agents mark leads for callback at a specific date and time. The system auto-skips that number until the scheduled slot — respecting customers and maximising conversions.',
  },
  {
    icon: '💬', bg: 'sk', badge: 'core',
    title: 'Bulk SMS Campaigns',
    desc: 'Send high-volume SMS campaigns to your contact lists in seconds. Schedule delivery, personalise messages, track delivery rates, and manage replies — all in-platform.',
  },
  {
    icon: '🎙️', bg: 'or', badge: 'live',
    title: 'Voicemail Drop',
    desc: 'Drop a pre-recorded voicemail the moment an answering machine picks up. Agents move to the next call instantly — dramatically improving agent utilisation and call throughput.',
  },
  {
    icon: '📥', bg: 'na', badge: 'core',
    title: 'Inbound Call Routing',
    desc: 'Smart inbound queue that routes incoming calls to available agents instantly. Full call-log history, real-time queue status, and missed-call alerts keep your team responsive.',
  },
  {
    icon: '💌', bg: 'gr', badge: 'core',
    title: 'SMS Inbox',
    desc: 'Centralised inbox for all inbound SMS messages across your numbers. Reply directly, manage conversations, and keep the full thread history alongside your call logs.',
  },
  {
    icon: '🔌', bg: 'pu', badge: 'core',
    title: 'Multi-Provider Support',
    desc: 'Twilio for enterprise reliability, BulkVS for BYOC cost savings, Plivo for global voice & SMS, or Telnyx for high-volume outbound — switch providers at any time without changing a single webhook.',
  },
  {
    icon: '⚖️', bg: 'ye', badge: 'core',
    title: 'DNC & TCPA Compliance',
    desc: 'Built-in Do-Not-Call list management and TCPA compliance tooling. Automatically scrub contacts before every campaign to keep your team protected and audit-ready.',
  },
  {
    icon: '📊', bg: 'or', badge: 'core',
    title: 'Real-Time Analytics',
    desc: 'Live dashboards showing active calls, connect rates, agent performance, and campaign progress. Export detailed reports for management or compliance reviews in seconds.',
  },
  {
    icon: '🏢', bg: 'na', badge: 'core',
    title: 'Multi-Tenant SaaS',
    desc: 'Every customer gets an isolated database and credentials. Superadmin controls plans, agent caps, and tenant provisioning. Built for agencies, resellers, and white-label deployments.',
  },
  {
    icon: '🔒', bg: 'gr', badge: 'core',
    title: 'Enterprise Security',
    desc: 'JWT-authenticated APIs, per-tenant database isolation, encrypted credential storage, and role-based access control. Your data never touches another tenant\'s environment.',
  },
];

const STEPS = [
  { num: '1', title: 'Connect Your Carrier', desc: 'Enter your Twilio, BulkVS, Telnyx, or Plivo credentials in Settings. Auto-configures webhooks in under 5 minutes.' },
  { num: '2', title: 'Import Contacts & Agents', desc: 'Upload contact groups via CSV. Add agents, set their roles, and optionally assign default campaigns.' },
  { num: '3', title: 'Launch a Campaign', desc: 'Select contact list, caller ID pool, calls-per-minute, and agent pool. Hit Start and your campaign is live.' },
  { num: '4', title: 'Agents Handle Live Calls', desc: 'When a customer picks up, your agent is connected in under 1 second. Full call controls and logging built in.' },
];

// ── Toast ─────────────────────────────────────────────────────────────────────
function Toast({ msg, type, onClose }) {
  useEffect(() => {
    const t = setTimeout(onClose, 5000);
    return () => clearTimeout(t);
  }, [onClose]);
  return (
    <div className={`lp-toast ${type}`} role="alert">
      {type === 'error' ? '❌' : type === 'info' ? 'ℹ️' : '✅'} {msg}
      <button onClick={onClose} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: 16 }}>✕</button>
    </div>
  );
}

function formatDynamicPlanFeature(text, plan) {
  if (!text) return '';
  if (typeof plan?.maxAgents === 'number' && /\bagent\s*seats?\b|\bunlimited\s*agents?\b/i.test(text)) {
    return plan.maxAgents >= 999 ? 'Unlimited agents' : `${plan.maxAgents} Agent seat${plan.maxAgents === 1 ? '' : 's'}`;
  }
  if (typeof plan?.maxCampaigns === 'number' && /\bactive\s*campaigns?\b|\bunlimited\s*campaigns?\b/i.test(text)) {
    return plan.maxCampaigns >= 999 ? 'Unlimited campaigns' : `${plan.maxCampaigns} Active campaign${plan.maxCampaigns === 1 ? '' : 's'}`;
  }
  return text;
}

// ── Pricing Card ──────────────────────────────────────────────────────────────
function PricingCard({ plan }) {
  const [loadingStripe, setLoadingStripe] = useState(false);
  const [loadingPayPal, setLoadingPayPal] = useState(false);
  const [toast, setToast]                 = useState(null);
  const [notConfigured, setNotConfigured] = useState(false);

  const checkout = async (provider) => {
    const setL = provider === 'stripe' ? setLoadingStripe : setLoadingPayPal;
    const url  = provider === 'stripe'
      ? `${API}/api/payments/stripe/create-session`
      : `${API}/api/payments/paypal/create-subscription`;
    setL(true);
    try {
      const r    = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ planTier: plan.tier }) });
      const data = await r.json();
      if (r.ok && data.url) { window.location.href = data.url; }
      else if (data.code === 'PAYMENT_NOT_CONFIGURED') {
        setNotConfigured(true);
        setToast({ msg: 'Payments not yet active — please use the contact form.', type: 'info' });
        setL(false);
      } else { setToast({ msg: data.message || 'Checkout unavailable.', type: 'error' }); setL(false); }
    } catch { setToast({ msg: 'Network error — try again.', type: 'error' }); setL(false); }
  };

  return (
    <>
      {toast && <Toast msg={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
      <article className={`lp-pricing-card${plan.featured ? ' featured' : ''}`} aria-label={`${plan.label} plan`}>
        {plan.featured && <div className="lp-pricing-popular">Most Popular</div>}
        <div className="lp-pricing-tier">{plan.label}</div>
        <div className="lp-pricing-label">{plan.label} Plan</div>
        <div className="lp-pricing-price"><sup>$</sup>{plan.price}<span>/mo</span></div>
        <p className="lp-pricing-tagline">{plan.tagline}</p>
        <hr className="lp-pricing-divider" />
        <ul className="lp-pricing-features">
          {(plan.features || []).map((f, i) => (
            <li key={i} className={f.included ? 'included' : ''}>
              <span className="lp-check">{f.included ? '✓' : '–'}</span>
              {formatDynamicPlanFeature(f.text, plan)}
              {f.soon && <span className="lp-soon-tag">Soon</span>}
            </li>
          ))}
        </ul>
        <hr className="lp-pricing-divider" />
        <div className="lp-pricing-ctas">
          {notConfigured ? (
            <a href="#enquiry" className="lp-btn lp-btn-primary" style={{ justifyContent: 'center', textAlign: 'center' }} onClick={scrollTo('enquiry')}>
              📬 Contact Us to Subscribe
            </a>
          ) : (
            <>
              <button id={`btn-stripe-${plan.tier}`} className="lp-btn lp-btn-stripe" onClick={() => checkout('stripe')} disabled={loadingStripe}>
                {loadingStripe ? '⏳ Redirecting…' : '💳 Subscribe with Stripe'}
              </button>
              <button id={`btn-paypal-${plan.tier}`} className="lp-btn lp-btn-paypal" onClick={() => checkout('paypal')} disabled={loadingPayPal}>
                {loadingPayPal ? '⏳ Redirecting…' : '🅿 Subscribe with PayPal'}
              </button>
            </>
          )}
        </div>
      </article>
    </>
  );
}

// ── Enquiry Form ──────────────────────────────────────────────────────────────
function EnquiryForm() {
  const [form,    setForm]    = useState({ name: '', email: '', phone: '', company: '', message: '' });
  const [loading, setLoading] = useState(false);
  const [toast,   setToast]   = useState(null);
  const [sent,    setSent]    = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault(); setLoading(true);
    try {
      const r    = await fetch(`${API}/api/enquiry`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const data = await r.json();
      if (r.ok) { setSent(true); setForm({ name: '', email: '', phone: '', company: '', message: '' }); }
      else { setToast({ msg: data.message || 'Failed to send.', type: 'error' }); }
    } catch { setToast({ msg: 'Network error. Try again.', type: 'error' }); }
    finally   { setLoading(false); }
  };

  const fld = (k) => ({ value: form[k], onChange: (e) => setForm(f => ({ ...f, [k]: e.target.value })) });

  const TRUST_ITEMS = [
    { icon: '⚡', title: 'Live in 30 Minutes',    desc: 'Guided setup with auto-webhook configuration. No DevOps needed.' },
    { icon: '🔒', title: 'Enterprise Security',    desc: 'Isolated databases per tenant, JWT auth, encrypted credentials.' },
    { icon: '🔌', title: 'Bring Your Own Carrier', desc: 'Twilio, BulkVS, Telnyx, or Plivo — your choice, your cost control.' },
    { icon: '📊', title: 'Full Compliance',         desc: 'Built-in DNC scrubbing and TCPA tools across every campaign.' },
    { icon: '💬', title: 'Bulk SMS Ready',          desc: 'Send thousands of SMS messages directly from the platform.' },
    { icon: '🎙️', title: 'Voicemail Drop',          desc: 'Pre-recorded messages dropped the instant an answering machine picks up.' },
  ];

  return (
    <section id="enquiry" className="lp-enquiry" aria-labelledby="enquiry-title">
      {toast && <Toast msg={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
      <div className="lp-enquiry-wrapper">
        <div>
          <div className="lp-section-eyebrow">Free Demo Available</div>
          <h2 id="enquiry-title" className="lp-section-title" style={{ marginBottom: 12 }}>Talk to Our Team</h2>
          <p className="lp-section-sub" style={{ marginBottom: 32 }}>
            Questions or want a personalised walkthrough? Leave us a message and we'll reach out within 24 hours.
          </p>
          <div className="lp-enquiry-form-card">
            {sent ? (
              <div className="lp-form-success">
                <div style={{ fontSize: 52 }}>🎉</div>
                <h3>Message received!</h3>
                <p>Our team will reach out within 24 hours.</p>
                <button className="lp-btn lp-btn-primary" onClick={() => setSent(false)}>Send Another Message</button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} aria-label="Enquiry form">
                <div className="lp-enquiry-grid">
                  <div className="lp-field">
                    <label htmlFor="enq-name">Full Name *</label>
                    <input id="enq-name" type="text" placeholder="Jane Smith" required {...fld('name')} />
                  </div>
                  <div className="lp-field">
                    <label htmlFor="enq-email">Email Address *</label>
                    <input id="enq-email" type="email" placeholder="jane@company.com" required {...fld('email')} />
                  </div>
                  <div className="lp-field">
                    <label htmlFor="enq-phone">Phone Number</label>
                    <input id="enq-phone" type="tel" placeholder="+1 (555) 000-0000" {...fld('phone')} />
                  </div>
                  <div className="lp-field">
                    <label htmlFor="enq-company">Company</label>
                    <input id="enq-company" type="text" placeholder="Acme Corp" {...fld('company')} />
                  </div>
                  <div className="lp-field lp-enquiry-full">
                    <label htmlFor="enq-message">Message</label>
                    <textarea id="enq-message" rows={4} placeholder="Tell us your team size, current dialing setup, or anything you'd like to know…" {...fld('message')} />
                  </div>
                </div>
                <div style={{ marginTop: 8 }}>
                  <button id="btn-enquiry-submit" type="submit" className="lp-btn lp-btn-primary lp-btn-lg" disabled={loading}>
                    {loading ? '⏳ Sending…' : 'Send Message →'}
                  </button>
                  <p style={{ marginTop: 10, fontSize: 12, color: 'var(--c-muted)' }}>No spam. We'll only reply to your enquiry.</p>
                </div>
              </form>
            )}
          </div>
        </div>

        <div className="lp-sidebar">
          {TRUST_ITEMS.map((t, i) => (
            <div key={i} className="lp-trust-card">
              <div className="lp-trust-card-icon">{t.icon}</div>
              <div>
                <div className="lp-trust-card-title">{t.title}</div>
                <div className="lp-trust-card-desc">{t.desc}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── Scroll helper ─────────────────────────────────────────────────────────────
const scrollTo = (id) => (e) => {
  e?.preventDefault?.();
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

// ── Main Page ─────────────────────────────────────────────────────────────────

// ── BlogSection ───────────────────────────────────────────────────────────────
function BlogSection() {
  const [posts, setPosts] = React.useState([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    (async () => {
      try {
        const r = await fetch(`${API}/api/public/blog?limit=3`);
        if (r.ok) {
          const d = await r.json();
          setPosts(d.posts || []);
        }
      } catch { /* silent */ }
      finally { setLoading(false); }
    })();
  }, []);

  return (
    <section className="lp-section" aria-labelledby="blog-title">
      <div className="lp-section-inner">
        <div className="lp-section-hd center">
          <div className="lp-section-eyebrow">Resources &amp; Insights</div>
          <h2 id="blog-title" className="lp-section-title">Latest from the Blog</h2>
          <p className="lp-section-sub">
            Tips, product updates, and industry insights to help your team dial smarter.
          </p>
        </div>

        {loading ? null : posts.length === 0 ? (
          <div className="lp-blog-placeholder">
            <span>&#128221; Blog coming soon — check back for articles, tutorials and industry insights.</span>
          </div>
        ) : (
          <div className="lp-blog-grid">
            {posts.map((post) => (
              <div key={post._id} className="lp-blog-card">
                {post.featuredImage ? (
                  <Link to={`/blog/${post.slug}`}>
                    <img src={post.featuredImage} alt={post.title} className="lp-blog-card-img" style={{ width: '100%', height: 180, objectFit: 'cover', display: 'block' }} />
                  </Link>
                ) : (
                  <div className="lp-blog-card-img" />
                )}
                <div className="lp-blog-card-body">
                  <span className="lp-blog-cat">{post.category}</span>
                  <div className="lp-blog-title">{post.title}</div>
                  <p className="lp-blog-excerpt">
                    {post.excerpt
                      ? post.excerpt.slice(0, 120) + (post.excerpt.length > 120 ? '…' : '')
                      : ''}
                  </p>
                  <div className="lp-blog-meta">
                    <span>{post.author}</span>
                    <span>&#183;</span>
                    <span>{post.readTime} min read</span>
                  </div>
                  <Link to={`/blog/${post.slug}`} className="lp-blog-link">Read More &#8594;</Link>
                </div>
              </div>
            ))}
          </div>
        )}
        {!loading && posts.length > 0 && (
          <div style={{ textAlign: 'center', marginTop: 28 }}>
            <Link to="/blog" className="lp-btn lp-btn-ghost">View All Articles &#8594;</Link>
          </div>
        )}
      </div>
    </section>
  );
}

const LandingPage = () => {
  const [plans, setPlans] = useState(FALLBACK_PLANS);
  const [seo, setSeo] = useState(null);

  useEffect(() => {
    removeStaticSeoTags();
    fetch(`${API}/api/plans`)
      .then(r => r.json())
      .then(data => { if (data.plans?.length === 3) setPlans(data.plans); })
      .catch(() => {});
    fetch(`${API}/api/public/seo`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        const s = data?.settings;
        if (s) {
          setSeo(s);
          injectGa4Runtime(s.googleAnalyticsId);
          syncVerificationMetaRuntime(s.googleSearchConsole);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const hash = window.location.hash?.replace(/^#/, '');
    if (hash) {
      setTimeout(() => {
        document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    }
  }, []);

  const canonicalUrl = normalizeCanonicalRoot(seo?.canonicalUrl, APP_URL);
  const metaTitle = seo?.siteTitle || 'NovaDial — AI Cloud Dialer & Outbound Voice Platform';
  const metaDesc = seo?.siteDescription || 'NovaDial: cloud auto dialer with manual calling, bulk SMS, voicemail drop, follow-up scheduling, inbound routing, and Twilio, BulkVS, Telnyx & Plivo support.';
  const metaKeywords = seo?.siteKeywords || 'NovaDial, auto dialer, BYOC dialer, bulk SMS, voicemail drop, cloud dialer, Twilio, BulkVS, Telnyx, Plivo, follow-up scheduler, outbound calling';
  const ogImage = seo?.ogImage || '';

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'NovaDial',
    url: canonicalUrl,
    applicationCategory: 'BusinessApplication',
    description: metaDesc,
    offers: plans.map(p => ({ '@type': 'Offer', name: p.label, price: p.price, priceCurrency: 'USD' })),
  };

  return (
    <>
      <Helmet>
        <title>{metaTitle}</title>
        <meta name="description" content={metaDesc} />
        <meta name="keywords" content={metaKeywords} />
        <meta name="robots" content="index, follow" />
        <link rel="canonical" href={canonicalUrl} />
        <meta property="og:type" content="website" />
        <meta property="og:title" content={metaTitle} />
        <meta property="og:description" content={metaDesc} />
        <meta property="og:url" content={canonicalUrl} />
        {ogImage && <meta property="og:image" content={ogImage} />}
        <script type="application/ld+json">{JSON.stringify(jsonLd)}</script>
      </Helmet>

      {/* ── Navbar ── */}
      <nav className="lp-nav" aria-label="Main navigation">
        <div className="lp-nav-inner">
          <a href="#hero" className="lp-nav-brand" onClick={scrollTo('hero')} aria-label="NovaDial home">
            Nova<span className="brand-dot">Dial</span>
          </a>
          <ul className="lp-nav-links">
            <li><a href="#services" onClick={scrollTo('services')}>Services</a></li>
            <li><a href="#how"      onClick={scrollTo('how')}>How It Works</a></li>
            <li><a href="#pricing"  onClick={scrollTo('pricing')}>Pricing</a></li>
            <li><Link to="/blog">Blog</Link></li>
            <li><a href="#enquiry"  onClick={scrollTo('enquiry')}>Contact</a></li>
          </ul>
          <div className="lp-nav-cta">
            <a href="#enquiry" className="lp-btn lp-btn-ghost" onClick={scrollTo('enquiry')}>Get Demo</a>
            <Link to="/auth-login" className="lp-btn lp-btn-primary">Log In →</Link>
          </div>
        </div>
      </nav>

      {/* ── Hero ── */}
      <section id="hero" className="lp-hero" aria-labelledby="hero-title">
        <div className="lp-hero-inner">
          {/* Left */}
          <div>
            <div className="lp-eyebrow">
              <span className="lp-eyebrow-dot" aria-hidden="true" />
              Outbound Calling + Bulk SMS + Voicemail Drop
            </div>
            <h1 id="hero-title" className="lp-hero-title">
              The Complete<br />
              <span className="hl">NovaDial</span> for<br />
              Sales Teams
            </h1>
            <p className="lp-hero-sub">
              Auto-dial thousands of contacts, drop voicemails instantly, send bulk SMS, and schedule follow-ups — all from one platform. Bring your own carrier: Twilio, BulkVS, Telnyx, or Plivo.
            </p>
            <div className="lp-hero-ctas">
              <a href="#enquiry" className="lp-btn lp-btn-primary lp-btn-lg" onClick={scrollTo('enquiry')}>Get a Free Demo →</a>
              <a href="#services" className="lp-btn lp-btn-navy lp-btn-lg" onClick={scrollTo('services')}>View All Services</a>
              <Link to="/auth-login" className="lp-btn lp-btn-ghost lp-btn-lg">Log In</Link>
            </div>
            <div className="lp-hero-stats" aria-label="Platform statistics">
              <div>
                <div className="lp-stat-num">99.9%</div>
                <div className="lp-stat-label">Uptime SLA</div>
              </div>
              <div>
                <div className="lp-stat-num">&lt; 1s</div>
                <div className="lp-stat-label">Agent connect time</div>
              </div>
              <div>
                <div className="lp-stat-num">4</div>
                <div className="lp-stat-label">Telephony providers</div>
              </div>
              <div>
                <div className="lp-stat-num">∞</div>
                <div className="lp-stat-label">Concurrent calls</div>
              </div>
            </div>
          </div>

          {/* Right — feature panel */}
          <div className="lp-hero-card" aria-hidden="true">
            <div className="lp-hero-card-head">
              <div className="dot red" /><div className="dot yellow" /><div className="dot green" />
              <span>NovaDial Platform</span>
            </div>
            <div className="lp-hero-items">
              {[
                { icon: '🚀', bg: 'or', title: 'Auto Dialer Campaigns',  desc: 'Multi-agent outbound with CPM throttle',     badge: null,   bType: '' },
                { icon: '📞', bg: 'gr', title: 'Manual Dialer',           desc: 'Instant dial, tagged + logged',             badge: 'New',  bType: 'new'  },
                { icon: '📅', bg: 'pu', title: 'Follow-Up Scheduler',     desc: 'Time-locked callbacks, auto-skip enabled',  badge: 'New',  bType: 'new'  },
                { icon: '💬', bg: 'or', title: 'Bulk SMS Campaigns',      desc: 'High-volume SMS with delivery tracking',    badge: 'Live', bType: 'live' },
                { icon: '🎙️', bg: 'gr', title: 'Voicemail Drop',          desc: 'Pre-recorded drop on answering machines',   badge: 'Live', bType: 'live' },
                { icon: '📥', bg: 'bl', title: 'Inbound Routing + SMS Inbox', desc: 'Queue, route, and reply all in one',   badge: null,   bType: '' },
              ].map((item, i) => (
                <div key={i} className="lp-hero-item">
                  <div className={`lp-hero-item-icon ${item.bg}`}>{item.icon}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="lp-hero-item-title">{item.title}</div>
                    <div className="lp-hero-item-desc">{item.desc}</div>
                  </div>
                  {item.badge && (
                    <div className={`lp-hero-item-badge ${item.bType}`}>{item.badge}</div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ── Trust Bar ── */}
      <div className="lp-trust" aria-label="Platform trust signals">
        <div className="lp-trust-inner">
          {[
            'DNC & TCPA Compliant',
            'Isolated Databases Per Tenant',
            'No Setup Fees',
            'Cancel Anytime',
            'Twilio · BulkVS · Telnyx · Plivo',
            'Bulk SMS Ready',
            'Voicemail Drop Built In',
          ].map((t, i) => (
            <div key={i} className="lp-trust-item">
              <div className="lp-trust-check">✓</div>
              {t}
            </div>
          ))}
        </div>
      </div>

      {/* ── Services / Features ── */}
      <section id="services" className="lp-section lp-section-alt" aria-labelledby="services-title">
        <div className="lp-section-inner">
          <div className="lp-section-hd center">
            <div className="lp-section-eyebrow">Platform Services</div>
            <h2 id="services-title" className="lp-section-title">
              Everything your team needs to dial, message & convert
            </h2>
            <p className="lp-section-sub">
              Auto dialing, bulk SMS, voicemail drop, follow-up scheduling, inbound routing — one platform, your carrier of choice.
            </p>
          </div>
          <div className="lp-services-grid">
            {SERVICES.map((s, i) => (
              <article key={i} className="lp-service-card">
                <div className={`lp-service-icon ${s.bg}`}>{s.icon}</div>
                <div className={`lp-service-badge ${s.badge}`}>
                  {s.badge === 'new' ? '✨ New' : s.badge === 'live' ? '🔴 Live' : 'Core'}
                </div>
                <h3 className="lp-service-title">{s.title}</h3>
                <p className="lp-service-desc">{s.desc}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ── Providers ── */}
      <div className="lp-providers" aria-label="Supported telephony providers">
        <div className="lp-providers-inner">
          <p className="lp-providers-label">Works with your existing telephony provider — switch any time</p>
          <div className="lp-providers-list">
            {[
              { icon: '📡', name: 'Twilio',  sub: 'Enterprise reliability & scale' },
              { icon: '📞', name: 'BulkVS',  sub: 'Cost-effective BYOC SIP trunking' },
              { icon: '⚡', name: 'Telnyx',  sub: 'High-volume outbound calling' },
              { icon: '📻', name: 'Plivo',   sub: 'Global voice & SMS carrier APIs' },
            ].map((p, i) => (
              <div key={i} className="lp-provider-chip">
                <span>{p.icon}</span>
                <div>
                  <div className="lp-provider-chip-name">{p.name}</div>
                  <div className="lp-provider-chip-sub">{p.sub}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── Latest Blog Posts ── */}
      <BlogSection />

      {/* ── How It Works ── */}
      <section id="how" className="lp-section lp-section-dark" aria-labelledby="how-title">
        <div className="lp-section-inner">
          <div className="lp-section-hd center">
            <div className="lp-section-eyebrow">Getting Started</div>
            <h2 id="how-title" className="lp-section-title">Up and running in under 30 minutes</h2>
            <p className="lp-section-sub">
              No complex configuration. No professional services. Connect your carrier and start dialing.
            </p>
          </div>
          <div className="lp-steps">
            {STEPS.map((s, i) => (
              <div key={i} className="lp-step">
                <div className="lp-step-num">{s.num}</div>
                <div className="lp-step-title">{s.title}</div>
                <p className="lp-step-desc">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Pricing ── */}
      <section id="pricing" className="lp-section lp-section-alt" aria-labelledby="pricing-title">
        <div className="lp-section-inner">
          <div className="lp-section-hd center">
            <div className="lp-section-eyebrow">Pricing</div>
            <h2 id="pricing-title" className="lp-section-title">Simple, transparent pricing</h2>
            <p className="lp-section-sub">
              Pay monthly, cancel anytime. Every plan includes instant tenant provisioning, isolated database, and all four telephony providers (Twilio, BulkVS, Telnyx, and Plivo).
            </p>
          </div>
          <div className="lp-pricing-grid">
            {plans.map(plan => <PricingCard key={plan.tier} plan={plan} />)}
          </div>
          <p style={{ textAlign: 'center', marginTop: 36, fontSize: 13, color: 'var(--c-muted)' }}>
            Need a custom plan?{' '}
            <a href="#enquiry" style={{ color: 'var(--c-orange)', fontWeight: 600, textDecoration: 'none' }} onClick={scrollTo('enquiry')}>
              Contact us →
            </a>
          </p>
        </div>
      </section>

      {/* ── Enquiry ── */}
      <EnquiryForm />

      {/* ── Footer ── */}
      <footer className="lp-footer" aria-label="Site footer">
        <div className="lp-footer-inner">
          <div className="lp-footer-top">
            <div className="lp-footer-brand">
              <div className="logo">Nova<span className="dot">Dial</span></div>
              <p>
                Cloud-based auto dialer with bulk SMS, voicemail drop, and follow-up scheduling. Supports Twilio, BulkVS, Telnyx, and Plivo. Built for high-velocity sales teams.
              </p>
            </div>
            <nav className="lp-footer-col" aria-label="Product links">
              <h4>Product</h4>
              <ul>
                <li><a href="#services" onClick={scrollTo('services')}>Services</a></li>
                <li><a href="#how"      onClick={scrollTo('how')}>How It Works</a></li>
                <li><a href="#pricing"  onClick={scrollTo('pricing')}>Pricing</a></li>
                <li><Link to="/blog">Blog</Link></li>
                <li><Link to="/auth-login">Log In</Link></li>
              </ul>
            </nav>
            <nav className="lp-footer-col" aria-label="Company links">
              <h4>Company</h4>
              <ul>
                <li><a href="#enquiry" onClick={scrollTo('enquiry')}>Contact Us</a></li>
                <li><a href="#enquiry" onClick={scrollTo('enquiry')}>Request Demo</a></li>
              </ul>
            </nav>
            <nav className="lp-footer-col" aria-label="Legal links">
              <h4>Legal</h4>
              <ul>
                <li><a href="/pages/terms-policy">Terms of Service</a></li>
                <li><a href="/pages/terms-policy">Privacy Policy</a></li>
                <li><a href="/pages/terms-policy">TCPA Compliance</a></li>
              </ul>
            </nav>
          </div>
          <div className="lp-footer-bottom">
            <span>© {new Date().getFullYear()} NovaDial. All rights reserved.</span>
            <span>Powered by Twilio · BulkVS · Telnyx · Plivo</span>
          </div>
        </div>
      </footer>
    </>
  );
};

export default LandingPage;
