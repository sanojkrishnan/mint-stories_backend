const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

// Exercise the startup validator without altering the application's environment.
function loadSettings(overrides) {
  return spawnSync(process.execPath, ['-e', `
    const { environment } = require('./src/config/env');
    console.log(JSON.stringify([environment.maxVideoBytes, environment.episodeAds]));
  `], {
    cwd: require('node:path').resolve(__dirname, '..'),
    env: { ...process.env, NODE_ENV: 'test', ...overrides }, encoding: 'utf8',
  });
}

// Ensure units and numeric coercion match service expectations.
test('deployment limits are validated before serving traffic', () => {
  const result = loadSettings({ VIDEO_UPLOAD_MAX_MIB: '64', EPISODE_ADS: '2' });
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout.trim().split('\n').at(-1)), [64 * 1024 * 1024, 2]);
  const invalid = loadSettings({ VIDEO_UPLOAD_MAX_MIB: '2049', EPISODE_ADS: '3' });
  assert.notEqual(invalid.status, 0);
  for (const setting of ['VIDEO_UPLOAD_MAX_MIB', 'EPISODE_ADS']) {
    assert.ok(invalid.stderr.includes(setting));
  }
});
