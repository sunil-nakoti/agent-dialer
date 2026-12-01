// server/db/connectionManager.js
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  MULTI-TENANT CONNECTION MANAGER
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//
//  Architecture:
//    - ONE physical TCP connection pool to MongoDB (established at startup).
//    - mongoose.connection is our "root" connection → used ONLY for shared auth
//      collections: User, LoginLog.
//    - Per-tenant databases are accessed via connection.useDb(dbName, { useCache: true }).
//      This returns a logical Connection object that shares the SAME socket pool —
//      no extra TCP handshakes, no memory leaks.
//
//  Database naming convention:
//    Root DB  →  dialer_root   (or whatever MONGO_URI points to)
//    Tenant   →  tenant_<adminMongoId>
//
//  Memory-leak prevention:
//    { useCache: true } tells Mongoose to store the sub-connection in an internal
//    Map keyed by DB name. Subsequent calls for the same tenantId return the
//    existing Connection from that Map — identical to a singleton pattern.
//    The number of logical Connection objects equals the number of distinct
//    admins that have ever made a request since the last server restart. This
//    is bounded and well-understood.
//
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

'use strict';

const mongoose = require('mongoose');

// ─── Internal cache reference ────────────────────────────────────────────────
// Mongoose maintains its own cache inside connection.useDb when useCache:true,
// but we also keep a local Set so we can log first-time tenant DB access.
const _knownTenants = new Set();

// ─── Connect to Root DB ──────────────────────────────────────────────────────

/**
 * Establish the single root MongoDB connection.
 * Called ONCE in app.js at startup.
 *
 * MONGO_URI should point to the shared root database, e.g.:
 *   mongodb://localhost:27017/dialer_root
 *   mongodb+srv://user:pass@cluster/dialer_root
 */
async function connectRootDb() {
  const uri = process.env.MONGO_URI;

  if (!uri) {
    console.error('❌ MONGO_URI is not defined in environment variables.');
    process.exit(1);
  }

  try {
    await mongoose.connect(uri);
    const dbName = mongoose.connection.db.databaseName;
    console.log(`✅ MongoDB root connection established → DB: "${dbName}"`);

    // Attach event listeners for operational visibility
    mongoose.connection.on('disconnected', () => {
      console.warn('⚠️  MongoDB root connection disconnected. Mongoose will attempt to reconnect...');
    });

    mongoose.connection.on('reconnected', () => {
      console.log('✅ MongoDB root connection re-established.');
    });

    mongoose.connection.on('error', (err) => {
      console.error('❌ MongoDB connection error:', err.message);
    });

  } catch (err) {
    console.error('❌ Failed to connect to MongoDB:', err.message);
    process.exit(1);
  }
}

// ─── Get Tenant DB Connection ────────────────────────────────────────────────

/**
 * Returns a Mongoose Connection scoped to the tenant's isolated database.
 *
 * Uses connection.useDb(dbName, { useCache: true }) which:
 *   1. Checks Mongoose's internal Connection cache for this dbName.
 *   2. Returns the existing logical Connection if found (O(1) lookup).
 *   3. Creates a new logical Connection (sharing the same TCP socket pool) only
 *      on the very first call for a given tenantId.
 *
 * This means 1,000 concurrent requests from the same admin create exactly ONE
 * logical Connection — there is no unbounded growth.
 *
 * @param {string} tenantId - The admin's MongoDB _id as a string.
 *                            Used to derive the DB name: "tenant_<tenantId>"
 * @returns {mongoose.Connection} A cached tenant-scoped Connection object.
 * @throws {Error} If called before connectRootDb() has succeeded, or if
 *                 tenantId is missing/invalid.
 */
function getTenantDb(tenantId) {
  if (!tenantId || typeof tenantId !== 'string' || tenantId.trim() === '') {
    throw new Error('getTenantDb: tenantId must be a non-empty string.');
  }

  if (mongoose.connection.readyState !== 1) {
    throw new Error(
      'getTenantDb: Root MongoDB connection is not ready. ' +
      'Ensure connectRootDb() has been awaited before first request.'
    );
  }

  const dbName = `tenant_${tenantId}`;

  // Log first-time access for a tenant (useful in production monitoring)
  if (!_knownTenants.has(dbName)) {
    _knownTenants.add(dbName);
    console.log(`🏠 [TenantDB] First access — activating tenant database: "${dbName}"`);
  }

  // { useCache: true } is the key to zero memory leaks.
  // Mongoose returns the same Connection object on every subsequent call.
  return mongoose.connection.useDb(dbName, { useCache: true });
}

// ─── Get Root DB Connection ──────────────────────────────────────────────────

/**
 * Returns the root Mongoose connection.
 * Use this only for models that must stay on the shared DB (User, LoginLog).
 *
 * @returns {mongoose.Connection}
 */
function getRootDb() {
  return mongoose.connection;
}

// ─── Diagnostics ─────────────────────────────────────────────────────────────

/**
 * Returns a snapshot of connection health for health-check endpoints.
 * readyState values: 0=disconnected, 1=connected, 2=connecting, 3=disconnecting
 *
 * @returns {{ status: string, activeTenants: number, readyState: number }}
 */
function getConnectionHealth() {
  return {
    status: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    readyState: mongoose.connection.readyState,
    activeTenants: _knownTenants.size,
    tenantDbs: [..._knownTenants],
  };
}

module.exports = {
  connectRootDb,
  getTenantDb,
  getRootDb,
  getConnectionHealth,
};
