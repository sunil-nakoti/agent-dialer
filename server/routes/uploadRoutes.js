// server/routes/uploadRoutes.js
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { protect, authorizeRoles } = require('../middleware/authMiddleware');

// Ensure upload directories exist
const uploadDir = path.join(__dirname, '../uploads/voicemails');
const blogImagesDir = path.join(__dirname, '../uploads/blog-images');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}
if (!fs.existsSync(blogImagesDir)) {
  fs.mkdirSync(blogImagesDir, { recursive: true });
}

const getPublicBaseUrl = ({ preferWebhook = false } = {}) => {
  const raw = preferWebhook
    ? (process.env.TWILIO_WEBHOOK_BASE_URL || process.env.PUBLIC_URL || process.env.APP_URL || '')
    : (process.env.PUBLIC_URL || process.env.APP_URL || process.env.TWILIO_WEBHOOK_BASE_URL || '');
  const cleaned = raw.trim().replace(/\/+$/, '');
  if (cleaned) {
    return /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  }
  return process.env.NODE_ENV === 'production'
    ? 'https://novadial.nksny.com'
    : `http://localhost:${process.env.PORT || 5053}`;
};

// Multer storage config
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    // e.g.  voicemail-1712345678901.mp3
    const unique = `voicemail-${Date.now()}${path.extname(file.originalname)}`;
    cb(null, unique);
  },
});

// Only allow audio files
const fileFilter = (req, file, cb) => {
  const allowedMimes = ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/ogg', 'audio/x-wav'];
  const allowedExts = ['.mp3', '.wav', '.ogg', '.m4a'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowedMimes.includes(file.mimetype) || allowedExts.includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Only audio files (MP3, WAV, OGG) are allowed.'), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB max
});

// Multer storage config for SuperAdmin blog & public raster images
const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const ALLOWED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

const imageStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, blogImagesDir);
  },
  filename: (req, file, cb) => {
    const rawExt = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_IMAGE_EXTS.has(rawExt) ? (rawExt === '.jpeg' ? '.jpg' : rawExt) : '.jpg';
    const unique = `blog-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`;
    cb(null, unique);
  },
});

const imageFileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();
  if (ALLOWED_IMAGE_MIMES.has(mime) && ALLOWED_IMAGE_EXTS.has(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Only JPG, PNG, WebP, or GIF image files are allowed.'), false);
  }
};

const imageUpload = multer({
  storage: imageStorage,
  fileFilter: imageFileFilter,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB max
});

/**
 * Verify raster image magic bytes on disk to reject spoofed extensions / HTML payloads.
 */
const isValidImageMagicBytes = (filePath) => {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, buf, 0, 12, 0);
    if (bytesRead < 4) return false;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true; // JPEG
    if (bytesRead >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true; // PNG
    if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return true; // GIF
    if (bytesRead >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return true; // WebP
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
};

/**
 * @route  POST /api/upload/voicemail
 * @desc   Upload an MP3/audio file for use as campaign voicemail
 * @access Protected
 */
router.post('/voicemail', protect, upload.single('voicemail'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: 'No file uploaded or invalid file type.' });
  }

  // Build the public URL that Twilio will use to stream the audio
  // We MUST use /api/upload/play/ instead of /uploads/voicemails/ because in production, 
  // Nginx routes ALL non-API traffic to the React frontend.
  const baseUrl = getPublicBaseUrl({ preferWebhook: true });
  const fileUrl = `${baseUrl}/api/upload/play/${req.file.filename}`;

  res.status(200).json({
    message: 'Voicemail uploaded successfully.',
    url: fileUrl,
    filename: req.file.filename,
  });
});

/**
 * @route  GET /api/upload/play/:filename
 * @desc   Play a specific voicemail file without exposing the public webhook URL directly
 * @access Public
 */
router.get('/play/:filename', (req, res) => {
  // [Hydrogen 4] Prevent path traversal outside uploads directory
  // Original: const filePath = path.join(uploadDir, req.params.filename);
  const safeName = path.basename(req.params.filename || '');
  const filePath = path.join(uploadDir, safeName);
  if (fs.existsSync(filePath)) {
    res.sendFile(filePath);
  } else {
    res.status(404).json({ message: 'File not found' });
  }
});

/**
 * @route  POST /api/upload/image
 * @desc   Upload a featured/article image from local device for SuperAdmin Blog Manager
 * @access SuperAdmin only
 */
router.post('/image', protect, authorizeRoles('superadmin'), imageUpload.single('image'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: 'No image uploaded or invalid file type.' });
  }

  if (!isValidImageMagicBytes(req.file.path)) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ message: 'Uploaded file is not a valid JPG, PNG, WebP, or GIF image.' });
  }

  const baseUrl = getPublicBaseUrl({ preferWebhook: false });
  const relativeUrl = `/api/upload/image/${req.file.filename}`;
  const fileUrl = `${baseUrl}${relativeUrl}`;

  return res.status(200).json({
    message: 'Image uploaded successfully.',
    url: fileUrl,
    relativeUrl,
    filename: req.file.filename,
  });
});

/**
 * @route  GET /api/upload/image/:filename
 * @desc   Serve uploaded blog images publicly under /api/* so Caddy/Nginx proxy & OG tags work cleanly
 * @access Public
 */
router.get('/image/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename || '');
  if (!/^blog-[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|gif)$/i.test(safeName)) {
    return res.status(400).json({ message: 'Invalid image filename' });
  }
  const filePath = path.join(blogImagesDir, safeName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ message: 'Image not found' });
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=604800');
  return res.sendFile(filePath);
});

// Error handler for multer
router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError || err.message) {
    return res.status(400).json({ message: err.message });
  }
  next(err);
});

module.exports = router;
