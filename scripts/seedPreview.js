const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const { environment } = require('../src/config/env');
const { connectDatabase } = require('../src/config/database');
const { createStorageService } = require('../src/services/storage.service');
const Category = require('../src/models/Category');
const Drama = require('../src/models/Drama');
const Episode = require('../src/models/Episode');
const { dramaSeeds, EPISODES_PER_DRAMA } = require('./seed');
const { makeEpisode } = require('./playDemo');

const previewEpisodeCount = 30;
const titles = ['Midnight Train', 'Winter Letters', 'Lost Horizon', 'Second Sunrise', 'The Silent Bay',
  'Echo Street', 'Paper Castles', 'Last Ferry', 'Borrowed Time', 'The Fifth Key', 'Northern Stars',
  'Glass Houses', 'Storm Signal', 'A Quiet Promise', 'The Long Return', 'City Lights', 'The Hidden Door',
  'Between Rivers', 'After September', 'Beyond the Hill'];

// Convert the demo generator output to the same local playlist layout as an upload.
async function prepareClip(number) {
  const directory = path.resolve(__dirname, '../.local-video/preview-clips');
  const suffix = String(number).padStart(12, '0');
  const prefix = 'episodes/' + suffix.padStart(24, '0') + '/00000000-0000-4000-8000-' + suffix;
  const target = path.resolve(__dirname, '../.local-video', prefix);
  const master = path.join(target, 'master.m3u8');
  if (!require('node:fs').existsSync(master)) {
    await makeEpisode(directory, number);
    const source = path.join(directory, String(number), 'preview');
    await fs.mkdir(path.join(target, '360p'), { recursive: true });
    const playlist = await fs.readFile(path.join(source, 'index.m3u8'), 'utf8');
    for (const segment of playlist.match(/index\d+\.ts/g)) {
      await fs.copyFile(path.join(source, segment), path.join(target, '360p', segment.slice(5)));
    }
    await fs.writeFile(path.join(target, '360p/index.m3u8'), playlist.replace(/index(\d+\.ts)/g, '$1'));
    const manifest = await fs.readFile(path.join(source, '../master.m3u8'), 'utf8');
    await fs.writeFile(master, manifest.replace('preview/', '360p/'));
  }
  return prefix + '/master.m3u8';
}

// Number the test artwork so page order and duplicate tiles are easy to inspect.
async function cover(number, width, height) {
  const filename = randomUUID() + '.jpg';
  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="#364153"/>
    <circle cx="${width * (number % 5) / 4}" cy="40%" r="220" fill="#3b82f6"/>
    <circle cx="50%" cy="40%" r="136" stroke="#ffffff" stroke-width="3" fill="none"/>
    <text x="50%" y="40%" dy="36" text-anchor="middle" font-size="110" fill="#ffffff">${String(number).padStart(2,'0')}</text>
  </svg>`;
  await createStorageService().uploadFile(await sharp(Buffer.from(svg)).jpeg().toBuffer(), 'covers/' + filename);
  return '/api/v1/covers/' + filename;
}

// Repair only the original seed placeholders, leaving uploaded episodes untouched.
async function repairSampleEpisodes() {
  let repaired = 0;
  for (const sample of dramaSeeds) {
    const drama = await Drama.findOne({ title: sample.title, tags: 'sample' });
    if (!drama) continue;
    // Provide a paid boundary for swipe tests without modifying the main preview set.
    if (sample.slug === 'letters-after-midnight') {
      const hlsPath = await prepareClip(11);
      await Episode.updateOne({ dramaId: drama._id, episodeNumber: 11 }, { $setOnInsert: {
        title: 'Episode 11', hlsPath, qualities: ['360p'], durationSeconds: 90, isFree: false, status: 'ready',
      } }, { upsert: true });
      await Drama.updateOne({ _id: drama._id }, { $max: { totalEpisodes: 11 } });
    }
    for (let number = 1; number <= EPISODES_PER_DRAMA; number++) {
      const label = String(number).padStart(2, '0');
      const filter = { dramaId: drama._id, episodeNumber: number,
        hlsPath: 'placeholders/' + sample.slug + '/episode-' + label + '/master.m3u8' };
      if (!await Episode.exists(filter)) continue;
      const hlsPath = await prepareClip(number);
      const result = await Episode.updateOne(filter, { $set: { hlsPath, qualities: ['360p'] } });
      repaired += result.modifiedCount;
    }
  }
  console.log('Repaired sample playlists:', repaired);
}

// Restrict fixtures to a standalone local development database and local files.
async function seedPreview() {
  if (environment.nodeEnv !== 'development' || !/^mongodb:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(environment.mongoUri)
      || environment.r2Bucket || environment.r2AccountId || environment.r2AccessKeyId || environment.r2SecretAccessKey) {
    throw new Error('Local development only');
  }
  await connectDatabase();
  await repairSampleEpisodes();
  const clips = [];
  // Reuse the numbered clips across all titles and bound concurrent encoders.
  for (let number = 1; number <= previewEpisodeCount; number += 2) {
    const batch = [number, number + 1].filter(value => value <= previewEpisodeCount);
    clips.push(...await Promise.all(batch.map(prepareClip)));
  }
  const category = await Category.findOneAndUpdate({ slug: 'test-preview-20' },
    { $setOnInsert: { name: 'Test Series', isActive: true, sortOrder: 0 } }, { upsert: true, returnDocument: 'after' });
  for (const [index, title] of titles.entries()) {
    const filter = { categoryIds: category._id, title };
    const date = new Date(Date.now() - index * 60000);
    let drama = await Drama.findOne(filter);
    if (!drama) drama = await Drama.create({ title, categoryIds: [category._id], tags: ['test-preview'],
      status: 'published', language: 'en', totalEpisodes: previewEpisodeCount, publishedAt: date, latestReleaseAt: date,
      coverUrl: await cover(index + 1, 450, 800), featuredCoverUrl: await cover(index + 1, 800, 450) });
    for (const [offset, hlsPath] of clips.entries()) {
      await Episode.updateOne({ dramaId: drama._id, episodeNumber: offset + 1 },
        { $setOnInsert: { title: 'Episode ' + (offset + 1), hlsPath, qualities: ['360p'],
          durationSeconds: 90, isFree: offset < 10, status: 'ready' } }, { upsert: true });
    }
    await Drama.updateOne({ _id: drama._id }, { $max: { totalEpisodes: previewEpisodeCount } });
  }
  await require('./previewThumbnails')();
  const ids = await Drama.distinct('_id', { categoryIds: category._id });
  console.log(ids.length, 'series,', await Episode.countDocuments({ dramaId: { $in: ids }, status: 'ready' }), 'episodes');
}

seedPreview().catch(error => {
  console.error(error.name, error.code, error.stderr || error.stack.split('\n')[1]);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
