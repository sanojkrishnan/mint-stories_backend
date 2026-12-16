const { connectDatabase } = require('../src/config/database');
const AdminUser = require('../src/models/AdminUser');
const { hashAdminPassword } = require('../src/services/adminAuth.service');

/** Validates env credentials and provisions the first super administrator. */
async function main() {
  const email = process.env.INITIAL_ADMIN_EMAIL;
  const password = process.env.INITIAL_ADMIN_PASSWORD;

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password || password.length < 12) {
    throw new Error('Set INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_PASSWORD (at least 12 characters).');
  }

  await connectDatabase();
  const existingCount = await AdminUser.countDocuments();

  if (existingCount > 0) {
    throw new Error('An admin already exists; first-admin provisioning is disabled.');
  }

  await AdminUser.create({
    email: email.trim().toLowerCase(),
    passwordHash: await hashAdminPassword(password),
    role: 'super_admin',
  });
  process.stdout.write('Created the initial super_admin account.\n');
}

main()
  .catch((error) => {
    const safeError = error.message === 'An admin already exists; first-admin provisioning is disabled.'
      || error.message.startsWith('Set INITIAL_ADMIN_');
    process.stderr.write(safeError
      ? `${error.message}\n`
      : 'Admin provisioning failed. Check environment values and database availability.\n');
    process.exitCode = 1;
  })
  .finally(async () => {
    await require('mongoose').disconnect();
  });
