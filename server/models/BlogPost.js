// server/models/BlogPost.js
'use strict';

const mongoose = require('mongoose');

const blogPostSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    slug: { type: String, unique: true, required: true, lowercase: true, trim: true },
    metaTitle: { type: String, trim: true },
    metaDescription: { type: String, trim: true },
    metaKeywords: { type: String, trim: true },
    ogImage: { type: String, trim: true },
    content: { type: String, required: true },
    excerpt: { type: String, maxlength: 300, trim: true },
    author: { type: String, default: 'BYOC Dialer Team', trim: true },
    category: {
      type: String,
      enum: ['Product', 'Industry', 'Tutorial', 'News', 'Tips'],
      default: 'Product',
    },
    tags: [{ type: String, trim: true }],
    status: { type: String, enum: ['draft', 'published'], default: 'draft' },
    featuredImage: { type: String, trim: true },
    readTime: { type: Number, default: 1 },
    viewCount: { type: Number, default: 0 },
    publishedAt: { type: Date },
  },
  { timestamps: true }
);

// ── Pre-save hook ─────────────────────────────────────────────────────────────
blogPostSchema.pre('save', function (next) {
  // Auto-generate slug from title if not set or if title changed and slug not manually set
  if (!this.slug && this.title) {
    this.slug = this.title
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
  }

  // Auto-calculate read time (words / 200, rounded up, min 1)
  if (this.content) {
    const wordCount = this.content.replace(/<[^>]*>/g, ' ').split(/\s+/).filter(Boolean).length;
    this.readTime = Math.max(1, Math.ceil(wordCount / 200));
  }

  // Set publishedAt when status changes to 'published'
  if (this.isModified('status') && this.status === 'published' && !this.publishedAt) {
    this.publishedAt = new Date();
  }

  next();
});

// Indexes for common query patterns
blogPostSchema.index({ slug: 1 });
blogPostSchema.index({ status: 1, publishedAt: -1 });
blogPostSchema.index({ category: 1, status: 1 });

const BlogPost = mongoose.model('BlogPost', blogPostSchema);
module.exports = BlogPost;
