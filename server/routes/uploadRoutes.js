// server/routes/uploadRoutes.js
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { protect } = require('../middleware/authMiddleware');

// Ensure upload directory exists
const uploadDir = path.join(__dirname, '../uploads/voicemails');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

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
  // [Hydrogen 4] Original: const baseUrl = process.env.TWILIO_WEBHOOK_BASE_URL || `http://localhost:${process.env.PORT || 5050}`;
  const baseUrl = process.env.TWILIO_WEBHOOK_BASE_URL || process.env.PUBLIC_URL || (process.env.NODE_ENV === 'production' ? 'https://novadial.nksny.com' : `http://localhost:${process.env.PORT || 5053}`);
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

// Error handler for multer
router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError || err.message) {
    return res.status(400).json({ message: err.message });
  }
  next(err);
});

module.exports = router;
