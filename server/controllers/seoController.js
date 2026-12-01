// server/controllers/seoController.js
'use strict';

const SeoSettings = require('../models/SeoSettings');

// ── getSeoSettings — get singleton (upsert empty if none) ────────────────────
const getSeoSettings = async (req, res) => {
  try {
    let settings = await SeoSettings.findOne().lean();
    if (!settings) {
      // Create an empty singleton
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

    const settings = await SeoSettings.findOneAndUpdate(
      {},
      { $set: updates },
      { new: true, upsert: true, runValidators: true }
    );

    res.json({ message: 'SEO settings updated.', settings });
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

module.exports = { getSeoSettings, updateSeoSettings, getRobotsTxt };
