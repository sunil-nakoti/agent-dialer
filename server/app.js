const express = require('express');
const cors = require('cors');
const cron = require('node-cron');
const path = require('path');
const fs = require('fs');
require('dotenv').config();

// Multi-tenant DB connection manager (replaces direct mongoose.connect)
const { connectRootDb, getConnectionHealth } = require('./db/connectionManager');

// [Hydrogen 4] Original: const app = express();
const app = express();
app.set('trust proxy', 1); // [Hydrogen 4] Trust Caddy/Cloudflare proxy
// [Hydrogen 4] Original: const PORT = process.env.PORT || 5050;
const PORT = process.env.PORT || 5053;

// Create uploads directory for voicemails (use lowercase to avoid case issues on Linux)
const uploadsDir = path.join(__dirname, 'uploads/voicemails');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Middleware
// Configure CORS. Allow localhost during development and any additional domains via ALLOWED_ORIGINS.
// [Hydrogen 4] Original: const defaultOrigins = ['https://byocdialer.nksny.com', 'http://localhost:5173', 'http://127.0.0.1:5173'];
const defaultOrigins = process.env.NODE_ENV === 'production' ? ['https://novadial.nksny.com', 'https://voiceagent.nksny.com'] : ['https://novadial.nksny.com', 'https://voiceagent.nksny.com', 'http://localhost:5173', 'http://127.0.0.1:5173'];
// [Hydrogen 4] Support CLIENT_ORIGIN / APP_URL alongside ALLOWED_ORIGINS
// Original: const envOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean);
const envOrigins = [process.env.CLIENT_ORIGIN, process.env.APP_URL, ...(process.env.ALLOWED_ORIGINS || '').split(',')]
  .map(o => (o || '').trim())
  .filter(Boolean);
const allowedOrigins = [...new Set([...defaultOrigins, ...envOrigins])];

app.use(cors({
  origin: allowedOrigins,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true,
  preflightContinue: false,
  optionsSuccessStatus: 204
}));

// ── Webhook routes MUST come before express.json() ──────────────────────────
// Stripe requires the raw request body buffer for signature verification.
const { paymentRouter, webhookRouter } = require('./routes/paymentRoutes');
app.use('/api/webhooks', webhookRouter);

// JSON / URL-encoded body parsers (applied AFTER webhook routes)
// 10MB limit — needed for BulkVS number imports (4000+ numbers pasted as text)
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Serve static files for voicemail uploads
app.use('/uploads/voicemails', express.static(uploadsDir));

// ── MongoDB Root Connection ──────────────────────────────────────────────────
// connectRootDb() establishes ONE physical connection to the root database.
// Per-tenant logical connections are created lazily on first request via
// getTenantDb() in connectionManager.js — no extra TCP sockets are opened.
// NOTE: connectRootDb() is awaited inside the app.listen callback below
//       to guarantee the DB is ready before the seeder runs.

// Load routes
console.log('Loading routes...');
const authRoutes = require('./routes/auth');
const contactRoutes = require('./routes/contactRoutes');
const settingRoutes = require('./routes/settingRoutes');
const agentRoutes = require('./routes/agentRoutes');
const twilioRoutes = require('./routes/twilioRoutes');
const complianceRoutes = require('./routes/compliance');
const dncRoutes = require('./routes/dncRoutes');
const dialerRoutes = require('./routes/dialerRoutes');
const { cleanOldCallLogs } = require('./utils/cleanupService');
const dashboardRoutes = require('./routes/dashboardRoutes');
const callLogRoutes = require('./routes/callLogRoutes');
const userRoutes = require('./routes/userRoutes');
const uploadRoutes = require('./routes/uploadRoutes');
const inboundRoutes = require('./routes/inboundRoutes');
const superAdminRoutes = require('./routes/superAdminRoutes');
const enquiryRoutes = require('./routes/enquiryRoutes');
const publicRoutes = require('./routes/publicRoutes');
const smsRoutes = require('./routes/smsRoutes');
const bulkvsNumberRoutes = require('./routes/bulkvsNumberRoutes');
const followUpRoutes     = require('./routes/followUpRoutes');
const telnyxNumberRoutes = require('./routes/telnyxNumberRoutes');
const plivoNumberRoutes  = require('./routes/plivoNumberRoutes');
const agentSimRoutes = require('./routes/agentSimRoutes');

// Apply API routes
app.use('/api/auth', authRoutes);
app.use('/api/contacts', contactRoutes);
app.use('/api/settings', settingRoutes);
app.use('/api/agents', agentRoutes);
app.use('/api/twilio', twilioRoutes);
app.use('/api/compliance', complianceRoutes);
app.use('/api/dnc', dncRoutes);
app.use('/api/dialer', dialerRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api', callLogRoutes);
app.use('/api/users', userRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/inbound', inboundRoutes);
app.use('/api/agentsim', agentSimRoutes);

// Super Admin routes (protected — superadmin role required)
app.use('/api/super-admin', superAdminRoutes);

// Payment API (Stripe sessions / PayPal subscriptions)
app.use('/api/payments', paymentRouter);

// SMS inbox + webhook (webhooks are public — Twilio & Plivo post without auth)
app.post('/api/sms/webhook', smsRoutes.webhookHandler);
app.post('/api/sms/plivo-webhook', smsRoutes.webhookHandler);
app.use('/api/sms', smsRoutes);

// BulkVS caller IDs (per-tenant import/manage)
app.use('/api/bulkvs-numbers', bulkvsNumberRoutes);

// Telnyx caller IDs (per-tenant manage)
app.use('/api/telnyx-numbers', telnyxNumberRoutes);

// Plivo caller IDs (per-tenant manage)
app.use('/api/plivo-numbers', plivoNumberRoutes);

// Follow-up scheduling + tracking
app.use('/api/followups', followUpRoutes);

// Public routes (no auth)
app.use('/api/enquiry', enquiryRoutes);
app.use('/api/plans', publicRoutes);
// Blog and SEO routes (protected admin + public endpoints in one router)
const blogRoutes = require('./routes/blogRoutes');
const { getRobotsTxt, syncSeoToHtmlFiles } = require('./controllers/seoController');
app.use('/api', blogRoutes);
app.get('/robots.txt', getRobotsTxt);


// ── Reconcile stale dialing logs every 2 minutes ─────────────────────────────
cron.schedule('*/2 * * * *', async () => {
  try {
    const { reconcileStuckCampaignCalls } = require('./controllers/dialerController');
    await reconcileStuckCampaignCalls();
  } catch (err) {
    console.error('[Cron] Stuck call watchdog error:', err.message);
  }
});

// ── CallLog cleanup — daily at 2 AM UTC ──────────────────────────────────────
cron.schedule('0 2 * * *', () => {
  console.log('[Cron] Running scheduled CallLog cleanup...');
  cleanOldCallLogs(30);
});

// ── Missed follow-ups — every 5 minutes ──────────────────────────────────────
// Marks follow-ups whose scheduledAt has passed as 'missed' so agents see them.
cron.schedule('*/5 * * * *', async () => {
  try {
    const { getConnectionHealth, getTenantDb } = require('./db/connectionManager');
    const { markMissedFollowUps } = require('./controllers/followUpController');
    const { tenantDbs } = getConnectionHealth();
    for (const dbName of tenantDbs) {
      const tenantId = dbName.replace(/^tenant_/, '');
      try {
        const tenantDb = getTenantDb(tenantId);
        await markMissedFollowUps(tenantDb);
      } catch (err) {
        console.error(`[Cron] FollowUp missed check failed for tenant ${tenantId}:`, err.message);
      }
    }
  } catch (err) {
    console.error('[Cron] Missed follow-up cron error:', err.message);
  }
});

// ── Auto-suspend overdue tenants — daily at 3 AM UTC ─────────────────────────
// Suspends admin accounts whose subscription has been past_due/canceled
// for more than 7 days AND whose payment gateway is NOT manual.
// Manual (super-admin provisioned) accounts are never auto-suspended by this job.
cron.schedule('0 3 * * *', async () => {
  try {
    const User = require('./models/User');
    const Subscription = require('./models/Subscription');
    const OVERDUE_DAYS = 7;
    const cutoff = new Date(Date.now() - OVERDUE_DAYS * 24 * 60 * 60 * 1000);

    // Find subscriptions that have been past_due or canceled since before the cutoff
    const overdueSubs = await Subscription.find({
      status: { $in: ['past_due', 'canceled'] },
      updatedAt: { $lte: cutoff },
    }).lean();

    let suspended = 0;
    for (const sub of overdueSubs) {
      const user = await User.findOne({ _id: sub.userId, role: 'admin', isSuspended: false });
      if (!user) continue;
      if (user.paymentGateway === 'manual') continue; // never auto-suspend manual accounts

      user.isSuspended = true;
      await user.save();
      suspended++;
      console.log(`[AutoSuspend] Suspended overdue tenant: ${user.email} (${sub.status})`);
    }

    if (suspended > 0) {
      console.log(`[AutoSuspend] Auto-suspended ${suspended} overdue tenant(s).`);
    } else {
      console.log('[AutoSuspend] No overdue tenants to suspend.');
    }
  } catch (err) {
    console.error('[AutoSuspend] Cron error:', err.message);
  }
});

console.log('All routes applied successfully.');

// Health check endpoint — includes multi-tenant DB diagnostics
app.get('/health', (req, res) => {
  const dbHealth = getConnectionHealth();
  res.status(200).json({
    status: 'ok',
    database: dbHealth,
  });
});

// Serve React frontend in production only if explicitly enabled and present
if (process.env.NODE_ENV === 'production') {
  const clientBuildDir = path.join(__dirname, 'client', 'build');
  const indexHtmlPath = path.join(clientBuildDir, 'index.html');
  const serveClient = process.env.SERVE_CLIENT === 'true' && fs.existsSync(indexHtmlPath);

  if (serveClient) {
    app.use(express.static(clientBuildDir));
    // Serve index.html for non-API GET requests
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api')) {
        return res.sendFile(indexHtmlPath);
      }
      next();
    });
  } else {
    const frontendUrl = process.env.FRONTEND_URL;
    // Provide a simple root handler to avoid ENOENT errors when no client build exists
    app.get('/', (req, res) => {
      if (frontendUrl) {
        return res.redirect(frontendUrl);
      }
      res.status(200).json({
        status: 'ok',
        message: 'API server running. No client build served. Set SERVE_CLIENT=true and include client/build to serve static frontend.',
      });
    });
  }
}

// Global Error Handling Middleware
app.use((err, req, res, next) => {
  console.error('GLOBAL ERROR HANDLER:', err.stack);
  res.status(err.statusCode || 500).json({
    status: err.status || 'error',
    message: process.env.NODE_ENV === 'production' ? 'Something went wrong!' : err.message,
  });
});

// Start Server
app.listen(PORT, async () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`JWT_SECRET check: ${process.env.JWT_SECRET ? 'Loaded' : 'NOT LOADED - CHECK .env'}`);
  console.log(`MONGO_URI check:  ${process.env.MONGO_URI ? 'Loaded' : 'NOT LOADED - CHECK .env'}`);
  console.log(`Mode: Multi-Tenant SaaS (Database-per-Tenant via useDb)`);
  console.log(`Root DB: ${(process.env.MONGO_URI || '').split('/').pop().split('?')[0] || 'dialer_root'}`);

  // ── MUST await DB connection before seeding ──────────────────────────────
  // connectRootDb() is async — we must await it here so the seeder never
  // runs against a not-yet-connected Mongoose instance.
  await connectRootDb();

  // Seed the Super Admin account on every boot (idempotent — skips if exists)
  const seedSuperAdmin = require('./utils/superAdminSeeder');
  await seedSuperAdmin();

  // Seed default plan configs (idempotent — only inserts if not present)
  const { seedPlanConfigs } = require('./models/PlanConfig');
  await seedPlanConfigs();

  // Re-inject saved SEO tags (Google Search Console / GA4 / Meta) into built HTML on every boot
  try {
    const SeoSettings = require('./models/SeoSettings');
    const savedSeo = await SeoSettings.findOne().lean();
    if (savedSeo) {
      const synced = syncSeoToHtmlFiles(savedSeo);
      if (synced.length) console.log(`✅ SEO tags synced to HTML: ${synced.join(', ')}`);
    }
  } catch (seoErr) {
    console.warn('[SEO] Startup HTML sync warning:', seoErr.message);
  }

  try {
    const { startActiveCampaignWorkersOnBoot } = require('./controllers/dialerController');
    await startActiveCampaignWorkersOnBoot();
    console.log('✅ Active campaign workers started');
  } catch (error) {
    console.error('❌ Error starting campaign workers:', error);
  }
});

module.exports = app;
