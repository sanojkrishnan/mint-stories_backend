const { MongoMemoryServer } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const media = ['media', 'staggered'].includes(process.argv[2]);
const { once } = require('node:events');

// Create disposable viewers and a representative catalogue without using real accounts.
async function seed() {
  const User = require('../src/models/User');
  const Admin = require('../src/models/AdminUser');
  const Drama = require('../src/models/Drama');
  const Episode = require('../src/models/Episode');
  const Category = require('../src/models/Category');
  const tokens = require('../src/services/token.service');
  const category = await Category.create({ name: 'Mystery', slug: 'mystery', isActive: true, sortOrder: 0 });
  const viewers = await User.insertMany(Array.from({ length: 1000 }, (_, index) => index % 2
    ? { type: 'guest' } : { type: 'registered', email: index + '@example.invalid', coins: 100 }));
  const admin = await Admin.create({ email: 'admin@example.invalid', passwordHash: 'disabled', role: 'super_admin' });
  const series = [];
  for (let index = 0; index < 20; index++) {
    const date = new Date(Date.now() - index * 86400000);
    const drama = await Drama.create({ title: 'Mystery ' + index, categoryIds: [category._id],
      status: 'published', language: 'en', totalEpisodes: 30, publishedAt: date, latestReleaseAt: date });
    const episodes = await Episode.insertMany(Array.from({ length: 30 }, (_, offset) => ({
      dramaId: drama._id, episodeNumber: offset + 1, title: 'Episode ' + (offset + 1), status: 'ready',
      durationSeconds: 90, isFree: offset < 10, qualities: ['360p'], hlsPath: 'episodes/000000000000000000000001/00000000-0000-4000-8000-000000000001/master.m3u8',
    })));
    series.push({ id: drama.id, episode: episodes[0].id });
  }
  await require('../src/services/builtinRewards.service').installRewards();
  await require('../src/services/catalogueSearch.service').initializeSearch();
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  return { series, viewers: viewers.map(user => tokens.createAccessToken(user)), admin: tokens.createAdminToken(admin) };
}

// Run only on loopback with fresh keys and remove the temporary session data on exit.
async function run() {
  const database = await MongoMemoryServer.create({ binary: { version: '7.0.14' } });
  const folder = fs.mkdtempSync(path.join(require('os').tmpdir(), 'mint-k6-'));
  let server;
  try {
    process.env.NODE_ENV = media ? 'development' : 'test';
    for (const key of ['R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ACCOUNT_ID', 'API_PUBLIC_BASE_URL']) {
      process.env[key] = '';
    }
    process.env.MONGODB_URI = database.getUri();
    for (const key of ['JWT_ACCESS_SECRET', 'JWT_ADMIN_SECRET', 'PLAYBACK_SIGNING_SECRET', 'OFFER_HISTORY_SECRET']) {
      process.env[key] = randomBytes(48).toString('hex');
    }
    await mongoose.connect(process.env.MONGODB_URI);
    const app = require('../src/app');
    const fixture = await seed();
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    fixture.port = server.address().port;
    fs.writeFileSync(path.join(folder, 'fixture.json'), JSON.stringify(fixture));
    fs.copyFileSync(path.join(__dirname, media ? 'media.k6.js' : 'journey.k6.js'), path.join(folder, 'journey.js'));
    const mode = media ? process.argv[2] : process.argv[2] === 'smoke' ? 'smoke' : 'load';
    const child = spawn('k6', ['run', '--quiet', '--no-usage-report', '-e', 'MODE=' + mode,
      '--summary-export', path.join(__dirname, mode + '.json'), 'journey.js'], { cwd: folder, stdio: 'inherit' });
    const [code] = await once(child, 'exit');
    process.exitCode = code ?? 1;
  } finally {
    server?.close();
    await mongoose.disconnect();
    await database.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
