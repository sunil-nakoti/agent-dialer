// server/routes/blogRoutes.js
'use strict';

const express = require('express');
const router = express.Router();

const { protect, authorizeRoles } = require('../middleware/authMiddleware');
const {
  createPost,
  updatePost,
  deletePost,
  listPosts,
  getPostBySlug,
  getPublicPosts,
} = require('../controllers/blogController');
const { getSeoSettings, getPublicSeoSettings, updateSeoSettings, getRobotsTxt } = require('../controllers/seoController');

// ── Superadmin middleware shorthand ───────────────────────────────────────────
const adminOnly = [protect, authorizeRoles('superadmin')];

// ── Protected blog routes (superadmin) ────────────────────────────────────────
router.post('/blog', ...adminOnly, createPost);
router.put('/blog/:id', ...adminOnly, updatePost);
router.delete('/blog/:id', ...adminOnly, deletePost);
router.get('/blog', ...adminOnly, listPosts);

// ── Protected SEO routes (superadmin) ────────────────────────────────────────
router.get('/seo', ...adminOnly, getSeoSettings);
router.put('/seo', ...adminOnly, updateSeoSettings);

// ── Public blog & SEO routes ──────────────────────────────────────────────────
router.get('/public/blog', getPublicPosts);
router.get('/public/blog/:slug', getPostBySlug);
router.get('/public/seo', getPublicSeoSettings);

// ── Public robots.txt ─────────────────────────────────────────────────────────
router.get('/robots.txt', getRobotsTxt);

module.exports = router;
