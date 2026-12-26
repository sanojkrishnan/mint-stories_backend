const path = require('node:path');
const fs = require('node:fs/promises');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const { environment } = require('../src/config/env');
const { connectDatabase } = require('../src/config/database');
const Episode = require('../src/models/Episode');
const { extractThumbnail } = require('../src/services/adminMedia.service');

// Only process local numbered demo clips, sharing one frame per identical source.
async function previewThumbnails() {
  const root = path.resolve(__dirname, '../.local-video');
  const missing = { status: 'ready', episodeNumber: { $gt: 1 },
    $or: [{ thumbnailUrl: null }, { thumbnailUrl: '' }, { thumbnailUrl: /^\/placeholders\// }] };
  const paths = await Episode.distinct('hlsPath', missing);
  await fs.mkdir(path.join(root, 'covers'), { recursive: true });
  let updated = 0;
  for (const source of paths) {
    if (!/^episodes\/\d{24}\/00000000-0000-4000-8000-\d{12}\/master\.m3u8$/.test(source)) continue;
    const filename = randomUUID() + '.jpg';
    const segment = path.join(root, path.dirname(source), '360p/0.ts');
    await extractThumbnail(require('ffmpeg-static') || environment.ffmpegPath, segment, path.join(root, 'covers', filename), 4);
    const result = await Episode.updateMany({ ...missing, hlsPath: source },
      { $set: { thumbnailUrl: '/api/v1/covers/' + filename } });
    updated += result.modifiedCount;
  }
  console.log('Updated demo episode thumbnails:', updated);
}

// Run independently without recreating demo series or changing their availability.
async function backfill() {
  if (environment.nodeEnv !== 'development' || !/^mongodb:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(environment.mongoUri)
      || environment.r2Bucket || environment.r2AccountId || environment.r2AccessKeyId || environment.r2SecretAccessKey) {
    throw new Error('Local development only');
  }
  await connectDatabase();
  await previewThumbnails();
}

if (require.main === module) backfill().catch(error => {
  console.error(error.name, error.code || error.message);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());

module.exports = previewThumbnails;
