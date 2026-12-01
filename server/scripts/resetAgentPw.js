const path = require('path');
const root = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(root, '.env') });
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const AgentAuth = require(path.join(root, 'models/AgentAuth'));
const { getTenantDb } = require(path.join(root, 'db/connectionManager'));
const { getModels } = require(path.join(root, 'models/tenantModels'));

const TARGET_EMAIL = process.argv[2];
const NEW_PASSWORD = process.argv[3] || 'Agent@2026!';

mongoose.connect(process.env.MONGO_URI).then(async () => {

  // List mode — no args
  if (!TARGET_EMAIL) {
    const entries = await AgentAuth.find();
    if (entries.length === 0) {
      console.log('\nNo agents registered yet.\n');
    } else {
      console.log('\n=== Registered Agents ===');
      for (const e of entries) {
        console.log(`\n  Email:    ${e.email}`);
        console.log(`  TenantID: ${e.tenantId}`);
        console.log(`  AgentID:  ${e.agentId}`);
      }
    }
    console.log('\nTo reset an agent password:');
    console.log('  node scripts/resetAgentPw.js <email> [new-password]\n');
    mongoose.disconnect(); return;
  }

  const entry = await AgentAuth.findOne({ email: TARGET_EMAIL.toLowerCase().trim() });
  if (!entry) {
    console.error(`\nERROR: No agent found with email: ${TARGET_EMAIL}\n`);
    process.exit(1);
  }

  // Hash new password
  const hash = await bcrypt.hash(NEW_PASSWORD, 12);

  // Update root DB AgentAuth index
  await AgentAuth.updateOne({ _id: entry._id }, { passwordHash: hash });

  // Update tenant DB Agent document (keep them in sync)
  try {
    const tenantDb = getTenantDb(entry.tenantId);
    const { Agent } = getModels(tenantDb);
    const agent = await Agent.findById(entry.agentId).select('+password');
    if (agent) {
      agent.password = NEW_PASSWORD; // pre-save hook hashes it
      await agent.save();
      console.log(`\n=== Agent Password Reset ===`);
      console.log(`  Email:    ${entry.email}`);
      console.log(`  Password: ${NEW_PASSWORD}`);
      console.log(`  TenantID: ${entry.tenantId}`);
      // [Hydrogen 4] Original: console.log(`\n  Login at: byocbyocdialer.nksny.com/agent-login\n`);
      console.log(`\n  Login at: ${process.env.APP_URL || 'https://novadial.nksny.com'}/agent-login\n`);
    }
  } catch (e) {
    console.warn('  (Tenant DB sync failed — root index updated only):', e.message);
    console.log(`\n  Email:    ${entry.email}`);
    console.log(`  Password: ${NEW_PASSWORD} (root index updated)\n`);
  }

  mongoose.disconnect();
}).catch(e => { console.error('DB Error:', e.message); process.exit(1); });
