

// server/models/Contact.js

const mongoose = require('mongoose');

const ContactSchema = new mongoose.Schema({
  firstName: {
    type: String,
    required: true,
    trim: true,
  },
  lastName: {
    type: String,
    required: false,
    trim: true,
  },
  mailingAddress: { type: String, trim: true },
  mailingCity: { type: String, trim: true },
  mailingState: { type: String, trim: true },
  mailingZip: { type: String, trim: true },
  propertyAddress: { type: String, trim: true },
  propertyCity: { type: String, trim: true },
  propertyState: { type: String, trim: true },
  propertyZip: { type: String, trim: true },
  phone1: { type: String, trim: true },
  phone2: { type: String, trim: true },
  phone3: { type: String, trim: true },
  // --- NEW: Generic City, State, Zip fields ---
  city: { type: String, trim: true },
  state: { type: String, trim: true },
  zip: { type: String, trim: true },
  isDNC: {
    type: Boolean,
    default: false, // Indicates if contact is on Do Not Call list
  },
  // [Hydrogen 4] Per-contact country prefix (phone1/2/3 stay 10-digit compatible)
  countryCode: {
    type: String,
    trim: true,
    default: '+1',
  },
  timeZone: {
    type: String,
    default: 'America/New_York', // Default timezone
  },
  groups: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ContactGroup',
  }],
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});




ContactSchema.pre('save', function (next) {
  this.updatedAt = Date.now();
  next();
});


// ============================================================
// 📚 LEARNING: WHY DO WE NEED INDEXES?
// ============================================================
// Without an index, MongoDB reads EVERY document in the collection
// to find what you're looking for. This is called a "Collection Scan".
//
// Example with 1,000,000 contacts:
//   - No index → MongoDB checks all 1,000,000 docs  → SLOW (~5-10 sec)
//   - With index → MongoDB jumps directly to matches → FAST (<50ms)
//
// Think of it like a book:
//   - No index = reading every page to find "MongoDB"
//   - With index = looking up "MongoDB" in the back-of-book index → go to page 342
//
// ⚠️  IMPORTANT: Each index takes extra disk space and slightly slows
//     down WRITES (inserts/updates). Only index fields you actually
//     query or sort on. Don't over-index.
// ============================================================


// INDEX 1: Sort by createdAt (Descending)
// ─────────────────────────────────────────
// In `getAllContacts`, we do: .sort({ createdAt: -1 })
// Without this index, MongoDB sorts ALL 1M docs in memory every request.
// -1 means "descending" (newest first). The index stores docs pre-sorted,
// so MongoDB reads them in order without any sorting work.
ContactSchema.index({ createdAt: -1 });


// INDEX 2: Lookup by Group ID
// ─────────────────────────────────────────
// In `getContactsByGroup`, we do: Contact.find({ groups: groupId })
// The `groups` field is an array of ObjectIds. MongoDB can index arrays
// (this is called a "Multikey Index"). Without this, every group view
// does a full scan across all contacts.
ContactSchema.index({ groups: 1 });  // 1 = ascending (direction matters less for equality lookups)


// INDEX 3 & 4: Search by First Name / Last Name
// ─────────────────────────────────────────
// In `getAllContacts` search, we do: { firstName: { $regex: search, $options: 'i' } }
// NOTE: $regex queries CAN use a prefix index (e.g. /^john/i) but NOT
// a mid-string regex (e.g. /john/i). These indexes still help for
// exact lookups and sorting by name.
ContactSchema.index({ firstName: 1 });
ContactSchema.index({ lastName: 1 });


// INDEX 5, 6, 7: Phone Number Lookups (DNC Check)
// ─────────────────────────────────────────
// In `getDashboardStats`, we do:
//   Contact.countDocuments({ $or: [{ phone1: { $in: dncPhoneNumbers } }, ...] })
// With 1M contacts and a large DNC list, this is extremely slow without indexes.
// Each phone field gets its own index so MongoDB can check each independently.
ContactSchema.index({ phone1: 1 });
ContactSchema.index({ phone2: 1 });
ContactSchema.index({ phone3: 1 });


// INDEX 8: Full-Text Search Index
// ─────────────────────────────────────────
// This is a special "Text Index" — very different from normal indexes.
// It tokenizes and stores words from the specified fields, allowing
// fast full-text search using MongoDB's $text operator.
//
// Example usage (in controller):
//   Contact.find({ $text: { $search: "John New York" } })
//   → This is much faster than using $regex on multiple fields!
//
// LIMITATION: A collection can only have ONE text index.
// We cover the most commonly searched fields here.
//
// 📝 TO USE THIS IN YOUR SEARCH QUERY (future upgrade):
//   Replace:  { firstName: { $regex: search, $options: 'i' } }
//   With:     { $text: { $search: search } }
ContactSchema.index(
  {
    firstName: 'text',
    lastName: 'text',
    mailingAddress: 'text',
    mailingCity: 'text',
    mailingState: 'text',
  },
  {
    name: 'contact_text_search', // Give it a name so you can find it in MongoDB Compass
    weights: {
      // "Weights" tell MongoDB which fields are more important in search ranking
      // Higher weight = field appears higher in results when matched
      firstName: 10,  // Matching a first name is most important
      lastName: 10,
      mailingCity: 5,
      mailingState: 3,
      mailingAddress: 1,
    }
  }
);


module.exports = mongoose.model('Contact', ContactSchema);