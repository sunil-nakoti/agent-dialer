const path = require('path');
const root = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(root, '.env') });
const mongoose = require('mongoose');
const User = require(path.join(root, 'models/User'));

const TARGET_EMAIL = process.argv[2];
const NEW_PASSWORD = process.argv[3] || 'TenantPass@2026!';

if (!TARGET_EMAIL) {
  console.log('\nUsage:  node scripts/resetTenantPw.js <email> [new-password]');
  console.log('Example: node scripts/resetTenantPw.js jane@company.com MyNewPass123!\n');

  // List all tenants when no args given
  mongoose.connect(process.env.MONGO_URI).then(async () => {
    const admins = await User.find({ role: 'admin' }).select('name email planTier createdAt');
    if (admins.length === 0) {
      console.log('No admin tenants provisioned yet.');
    } else {
      console.log('=== Provisioned Tenants ===');
      admins.forEach((u, i) => {
        console.log(`\n  [${i + 1}] Name:  ${u.name}`);
        console.log(`       Email: ${u.email}`);
        console.log(`       Plan:  ${u.planTier}`);
        console.log(`       Since: ${new Date(u.createdAt).toLocaleDateString()}`);
      });
    }
    console.log('\nTo reset a password, run:');
    console.log('  node scripts/resetTenantPw.js <email> [new-password]');
    mongoose.disconnect();
  }).catch(e => { console.error('DB Error:', e.message); process.exit(1); });

  return;
}

mongoose.connect(process.env.MONGO_URI).then(async () => {
  const user = await User.findOne({ email: TARGET_EMAIL.toLowerCase().trim(), role: 'admin' });

  if (!user) {
    console.error('\nERROR: Admin user not found for email:', TARGET_EMAIL);
    console.error('Run without arguments to list all tenants.\n');
    process.exit(1);
  }

  user.password = NEW_PASSWORD;
  await user.save(); // bcrypt hashing applied by pre-save hook

  console.log('\n=== Password Reset Successfully ===');
  console.log('  Name:     ', user.name);
  console.log('  Email:    ', user.email);
  console.log('  Password: ', NEW_PASSWORD);
  console.log('  Plan:     ', user.planTier);
  // [Hydrogen 4] Original: console.log('\n  Login at: byocbyocdialer.nksny.com/auth-login');
  console.log(`\n  Login at: ${process.env.APP_URL || 'https://novadial.nksny.com'}/auth-login`);
  console.log('  (Change this password after first login!)\n');
  mongoose.disconnect();
}).catch(e => { console.error('DB Error:', e.message); process.exit(1); });
