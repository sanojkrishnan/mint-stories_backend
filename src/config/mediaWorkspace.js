const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const { environment } = require('./env');

// Fail closed if production uploads would land on a persistent filesystem.
async function mediaWorkspace(mode = environment.nodeEnv, directory = process.env.MEDIA_WORK_DIR) {
  if (mode !== 'production') return os.tmpdir();
  const root = directory || '/dev/shm';
  if (process.platform !== 'linux' || !path.isAbsolute(root) || (await fs.statfs(root)).type !== 0x01021994) {
    throw new Error('Production video processing requires a Linux tmpfs mount.');
  }
  return root;
}

module.exports = { mediaWorkspace };
