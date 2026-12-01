// server/models/SeoSettings.js
'use strict';

const mongoose = require('mongoose');

const seoSettingsSchema = new mongoose.Schema(
  {
    siteTitle: { type: String, trim: true },
    siteDescription: { type: String, trim: true },
    siteKeywords: { type: String, trim: true },
    ogImage: { type: String, trim: true },
    googleAnalyticsId: { type: String, trim: true },
    googleSearchConsole: { type: String, trim: true },
    robotsTxt: { type: String },
    canonicalUrl: { type: String, trim: true },
    twitterHandle: { type: String, trim: true },
    linkedinUrl: { type: String, trim: true },
  },
  { timestamps: true }
);

const SeoSettings = mongoose.model('SeoSettings', seoSettingsSchema);
module.exports = SeoSettings;
