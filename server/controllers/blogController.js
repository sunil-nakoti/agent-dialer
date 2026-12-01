// server/controllers/blogController.js
'use strict';

const BlogPost = require('../models/BlogPost');

// ── Helper: build slug from title ─────────────────────────────────────────────
function toSlug(title) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

// ── createPost — superadmin only ──────────────────────────────────────────────
const createPost = async (req, res) => {
  try {
    const {
      title, slug, metaTitle, metaDescription, metaKeywords, ogImage,
      content, excerpt, author, category, tags, status, featuredImage,
    } = req.body;

    if (!title || !content) {
      return res.status(400).json({ message: 'Title and content are required.' });
    }

    // Derive slug early so we can check uniqueness before save
    const rawSlug = slug ? slug.toLowerCase().trim() : toSlug(title);

    const post = new BlogPost({
      title, slug: rawSlug, metaTitle, metaDescription, metaKeywords, ogImage,
      content, excerpt, author, category, tags, status, featuredImage,
    });

    await post.save();
    res.status(201).json({ message: 'Blog post created.', post });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: 'A post with this slug already exists. Please use a different title or slug.' });
    }
    console.error('[Blog] createPost error:', err.message);
    res.status(500).json({ message: 'Server error creating blog post.' });
  }
};

// ── updatePost — superadmin only ──────────────────────────────────────────────
const updatePost = async (req, res) => {
  try {
    const post = await BlogPost.findById(req.params.id);
    if (!post) return res.status(404).json({ message: 'Post not found.' });

    const allowedFields = [
      'title', 'slug', 'metaTitle', 'metaDescription', 'metaKeywords', 'ogImage',
      'content', 'excerpt', 'author', 'category', 'tags', 'status', 'featuredImage',
    ];

    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        post[field] = req.body[field];
      }
    });

    await post.save();
    res.json({ message: 'Blog post updated.', post });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: 'A post with this slug already exists.' });
    }
    console.error('[Blog] updatePost error:', err.message);
    res.status(500).json({ message: 'Server error updating blog post.' });
  }
};

// ── deletePost — superadmin only ──────────────────────────────────────────────
const deletePost = async (req, res) => {
  try {
    const post = await BlogPost.findByIdAndDelete(req.params.id);
    if (!post) return res.status(404).json({ message: 'Post not found.' });
    res.json({ message: 'Blog post deleted.' });
  } catch (err) {
    console.error('[Blog] deletePost error:', err.message);
    res.status(500).json({ message: 'Server error deleting blog post.' });
  }
};

// ── listPosts — admin view (all statuses, paginated, searchable) ───────────────
const listPosts = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 10);
    const skip = (page - 1) * limit;

    const filter = {};
    if (req.query.status && ['draft', 'published'].includes(req.query.status)) {
      filter.status = req.query.status;
    }
    if (req.query.search) {
      filter.title = { $regex: req.query.search, $options: 'i' };
    }

    const [posts, total] = await Promise.all([
      BlogPost.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      BlogPost.countDocuments(filter),
    ]);

    const pages = Math.ceil(total / limit);
    res.json({ posts, total, page, pages });
  } catch (err) {
    console.error('[Blog] listPosts error:', err.message);
    res.status(500).json({ message: 'Server error listing blog posts.' });
  }
};

// ── getPostBySlug — public, increments viewCount ─────────────────────────────
const getPostBySlug = async (req, res) => {
  try {
    const post = await BlogPost.findOneAndUpdate(
      { slug: req.params.slug, status: 'published' },
      { $inc: { viewCount: 1 } },
      { new: true }
    ).lean();

    if (!post) return res.status(404).json({ message: 'Post not found or not published.' });
    res.json({ post });
  } catch (err) {
    console.error('[Blog] getPostBySlug error:', err.message);
    res.status(500).json({ message: 'Server error fetching blog post.' });
  }
};

// ── getPublicPosts — public listing of published posts ────────────────────────
const getPublicPosts = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, Math.min(50, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const filter = { status: 'published' };
    if (req.query.category) {
      filter.category = req.query.category;
    }

    const [posts, total] = await Promise.all([
      BlogPost.find(filter)
        .sort({ publishedAt: -1 })
        .skip(skip)
        .limit(limit)
        .select('-content') // exclude heavy content from listing
        .lean(),
      BlogPost.countDocuments(filter),
    ]);

    const pages = Math.ceil(total / limit);
    res.json({ posts, total, page, pages });
  } catch (err) {
    console.error('[Blog] getPublicPosts error:', err.message);
    res.status(500).json({ message: 'Server error fetching public blog posts.' });
  }
};

module.exports = {
  createPost,
  updatePost,
  deletePost,
  listPosts,
  getPostBySlug,
  getPublicPosts,
};
