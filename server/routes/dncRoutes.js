// server/routes/dncRoutes.js
const express = require('express');
const router  = express.Router();
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');

const { protect }          = require('../middleware/authMiddleware');
const { tenantMiddleware } = require('../middleware/tenantMiddleware');
const {
  getContacts,
  createContact,
  updateContact,
  deleteContact,
  importContacts,
  exportContacts,
} = require('../controllers/dncController');

// ── Multer (CSV upload) ─────────────────────────────────────────────────────
const uploadDir = path.join(__dirname, '../../uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename:    (req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`),
});

const acceptedCsvMimeTypes = [
  'text/csv', 'application/csv', 'application/vnd.ms-excel',
  'text/comma-separated-values', 'application/x-csv', 'text/x-csv', 'text/plain',
];

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    if (acceptedCsvMimeTypes.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Invalid file type. Only CSV files are allowed.'), false);
  },
  limits: { fileSize: 10 * 1024 * 1024 },
});

// ── Routes — all protected + tenant-scoped ──────────────────────────────────
router.get('/',    protect, tenantMiddleware, getContacts);
router.post('/',   protect, tenantMiddleware, createContact);
router.put('/:id', protect, tenantMiddleware, updateContact);
router.delete('/:id', protect, tenantMiddleware, deleteContact);

// CSV import — multer runs before tenantMiddleware (file handling doesn't need DB)
router.post('/import', protect, tenantMiddleware, upload.single('file'), importContacts);
router.get('/export',  protect, tenantMiddleware, exportContacts);

module.exports = router;