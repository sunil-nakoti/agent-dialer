const mongoose = require('mongoose');

const dncContactSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Name is required'],
    trim: true,
  },
  phone: {
    type: String,
    required: [true, 'Phone number is required'],
    unique: true,
    trim: true,
  },
  email: {
    type: String,
    trim: true,
  },
  dateAdded: {
    type: Date,
    default: Date.now,
  },
  reason: {
    type: String,
    default: 'Customer Request',
  },
});

// ============================================================
// 📚 LEARNING: DNCContact Indexes
// ============================================================
//
// INDEX 1: phone — already has { unique: true } in the schema above,
//   which automatically creates a unique index. No extra index needed.
//
// INDEX 2: dateAdded — for date-range filtering
// ─────────────────────────────────────────────
// The DNC list page supports filtering by startDate + endDate:
//   DNCContact.find({ dateAdded: { $gte: start, $lte: end } })
// Without this index: full scan of DNC collection.
dncContactSchema.index({ dateAdded: -1 });

// INDEX 3: Text index on name + phone + email — for fast search
// ─────────────────────────────────────────────────────────────
// Current dncController uses $regex for search — slow on large DNC lists.
// A text index converts search to $text which uses an inverted index.
//
// 📚 NOTE: $regex with $options:'i' is O(N) — it scans every document.
//   $text search is O(log N) — uses a B-tree-like inverted index structure.
//
// Usage in query: { $text: { $search: "john" } } instead of $regex.
// (The dncController will be updated to prefer $text when search is provided)
dncContactSchema.index({ name: 'text', phone: 'text', email: 'text' });

module.exports = mongoose.model('DNCContact', dncContactSchema);
