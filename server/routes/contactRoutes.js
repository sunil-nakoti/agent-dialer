// server/routes/contactRoutes.js
const express = require('express');
const router  = express.Router();
const contactController = require('../controllers/contactController');
const multer  = require('multer');
const { protect }          = require('../middleware/authMiddleware');
const { tenantMiddleware } = require('../middleware/tenantMiddleware');

// ── Multer (CSV in-memory) ──────────────────────────────────────────────────
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024 }, // 200 MB
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'text/csv' || file.originalname.endsWith('.csv')) cb(null, true);
    else cb(new Error('Only CSV files are allowed'), false);
  },
});

// ── Routes — all protected + tenant-scoped ──────────────────────────────────
router.post('/parse-csv',          protect, tenantMiddleware, upload.single('file'), contactController.parseCSV);
router.post('/import',             protect, tenantMiddleware, upload.single('file'), contactController.importContacts);
router.post('/import-async',       protect, tenantMiddleware, upload.single('file'), contactController.importContactsAsync);
router.get('/import-status/:jobId', contactController.getImportStatus); // Public — reads only in-memory Map, no DB


router.get('/groups',             protect, tenantMiddleware, contactController.getContactGroups);
router.get('/groups/:groupId',    protect, tenantMiddleware, contactController.getContactsByGroup);
router.post('/groups',            protect, tenantMiddleware, contactController.createGroup);
router.delete('/groups/:groupId', protect, tenantMiddleware, contactController.deleteGroup);

router.get('/',                   protect, tenantMiddleware, contactController.getAllContacts);
router.delete('/:contactId',      protect, tenantMiddleware, contactController.deleteContact);
router.get('/dashboard-stats',    protect, tenantMiddleware, contactController.getDashboardStats);

// ── Error handler for Multer ────────────────────────────────────────────────
router.use((err, req, res, next) => {
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ message: 'File too large. Maximum allowed size is 200MB.' });
  if (err.message === 'Only CSV files are allowed') return res.status(415).json({ message: 'Invalid file type. Only CSV files are allowed.' });
  console.error('[ContactRoutes] Unhandled error:', err.message);
  return res.status(500).json({ message: err.message || 'An unexpected error occurred' });
});

module.exports = router;
