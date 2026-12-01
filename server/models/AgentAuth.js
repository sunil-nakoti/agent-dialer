// server/models/AgentAuth.js
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  ROOT-DB AGENT AUTH INDEX
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//
//  Problem:
//    In multi-tenant architecture, full Agent documents live in the tenant DB
//    (tenant_<adminId>). At login time we only have an email and password —
//    we don't yet know which admin the agent belongs to, so we cannot resolve
//    the tenant DB without an additional lookup.
//
//  Solution:
//    This model lives on the ROOT database and stores a minimal auth record
//    per agent: { email, passwordHash, tenantId, agentId }.
//
//    Login flow:
//      1. Agent submits email + password to POST /api/agents/login
//      2. agentController queries THIS model (root DB) by email → gets tenantId
//      3. Uses getTenantDb(tenantId) to get the agent's full record
//      4. Issues JWT with { id: agentId, role: 'agent', tenantId }
//
//    Create/update flow:
//      When an admin creates or updates an agent password, agentController
//      writes to BOTH the tenant DB (full Agent) AND this index (auth only).
//
//    Delete flow:
//      When an admin deletes an agent, this index entry is also removed.
//
//  Security:
//    - No business data stored here (no name, phone, etc.)
//    - Password hashing is handled in agentController before storage
//    - This record is authoritative only for login resolution
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

'use strict';

const mongoose = require('mongoose');

const agentAuthSchema = new mongoose.Schema({
  // The agent's login email — must be globally unique across all tenants
  email: {
    type: String,
    required: [true, 'Email is required'],
    unique: true,
    trim: true,
    lowercase: true,
    match: [/\S+@\S+\.\S+/, 'Please enter a valid email address'],
    index: true, // Primary lookup field at login time
  },

  // Bcrypt hashed password — mirrored from the tenant Agent document
  passwordHash: {
    type: String,
    required: [true, 'Password hash is required'],
    select: false, // Never returned in queries unless explicitly requested
  },

  // The owning admin's MongoDB _id (string). Determines which
  // tenant DB to use for full agent data.
  tenantId: {
    type: String,
    required: [true, 'TenantId (admin _id) is required'],
    index: true,
  },

  // The agent's _id in the tenant DB — allows direct lookup after resolving tenant
  agentId: {
    type: mongoose.Schema.Types.ObjectId,
    required: [true, 'AgentId is required'],
  },
}, {
  timestamps: true,
  collection: 'agentauths', // Explicit collection name in root DB
});

// Compound index: tenantId + email — useful for admin-scoped lookups
agentAuthSchema.index({ tenantId: 1, email: 1 });

const AgentAuth = mongoose.model('AgentAuth', agentAuthSchema);

module.exports = AgentAuth;
