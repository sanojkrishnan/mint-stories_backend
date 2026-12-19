const mongoose = require('mongoose');
const { connectDatabase } = require('../src/config/database');
const Category = require('../src/models/Category');
const Drama = require('../src/models/Drama');
const Episode = require('../src/models/Episode');

const EPISODES_PER_DRAMA = 10;

const categorySeeds = [
  { name: 'Romance', slug: 'sample-romance', sortOrder: 1, isActive: true },
  { name: 'Mystery', slug: 'sample-mystery', sortOrder: 2, isActive: true },
  { name: 'Drama', slug: 'sample-drama', sortOrder: 3, isActive: true },
];

const dramaSeeds = [
  {
    title: 'Sample: Letters After Midnight',
    synopsis: 'A late-night letter changes the course of two neighbors’ lives.',
    slug: 'letters-after-midnight',
    categorySlug: 'sample-romance',
    tags: ['sample', 'romance', 'letters'],
  },
  {
    title: 'Sample: The Clockmaker’s Secret',
    synopsis: 'A curious apprentice finds a clue hidden inside an old clock.',
    slug: 'the-clockmakers-secret',
    categorySlug: 'sample-mystery',
    tags: ['sample', 'mystery', 'secret'],
  },
  {
    title: 'Sample: Second Chance at Dawn',
    synopsis: 'Two former friends meet again while rebuilding a small café.',
    slug: 'second-chance-at-dawn',
    categorySlug: 'sample-drama',
    tags: ['sample', 'drama', 'reunion'],
  },
  {
    title: 'Sample: Echoes in the Rain',
    synopsis: 'A musician follows a familiar melody back to her hometown.',
    slug: 'echoes-in-the-rain',
    categorySlug: 'sample-romance',
    tags: ['sample', 'romance', 'music'],
  },
  {
    title: 'Sample: The Last Red Thread',
    synopsis: 'A family mystery unfolds through a series of old photographs.',
    slug: 'the-last-red-thread',
    categorySlug: 'sample-mystery',
    tags: ['sample', 'mystery', 'family'],
  },
];

/** Inserts or refreshes the sample catalogue without deleting unrelated data. */
async function seedDatabase({
  connect = connectDatabase,
  disconnect = () => mongoose.disconnect(),
  CategoryModel = Category,
  DramaModel = Drama,
  EpisodeModel = Episode,
  nodeEnv = process.env.NODE_ENV,
} = {}) {
  assertSeedAllowed(nodeEnv);

  try {
    await connect();
    const categoriesBySlug = new Map();

    for (const categorySeed of categorySeeds) {
      const category = await CategoryModel.findOneAndUpdate(
        { slug: categorySeed.slug },
        { $set: categorySeed },
        { new: true, upsert: true, setDefaultsOnInsert: true },
      );
      categoriesBySlug.set(category.slug, category);
    }

    const dramasBySlug = new Map();

    for (let index = 0; index < dramaSeeds.length; index += 1) {
      const dramaSeed = dramaSeeds[index];
      const category = categoriesBySlug.get(dramaSeed.categorySlug);
      const dramaValues = {
        title: dramaSeed.title,
        synopsis: dramaSeed.synopsis,
        coverUrl: `/placeholders/covers/${dramaSeed.slug}.jpg`,
        categoryIds: [category._id],
        tags: dramaSeed.tags,
        language: 'en',
        totalEpisodes: EPISODES_PER_DRAMA,
        status: 'published',
        latestReleaseAt: new Date(Date.UTC(2026, 0, index + 1)),
        publishedAt: new Date(Date.UTC(2026, 0, index + 1)),
      };
      const drama = await DramaModel.findOneAndUpdate(
        { title: dramaSeed.title },
        { $set: dramaValues },
        { new: true, upsert: true, setDefaultsOnInsert: true },
      );
      dramasBySlug.set(dramaSeed.slug, drama);
    }

    const episodeOperations = [];

    for (const dramaSeed of dramaSeeds) {
      const drama = dramasBySlug.get(dramaSeed.slug);

      for (let episodeNumber = 1; episodeNumber <= EPISODES_PER_DRAMA; episodeNumber += 1) {
        const episodeLabel = String(episodeNumber).padStart(2, '0');
        const episodeValues = {
          title: `Episode ${episodeLabel}`,
          thumbnailUrl: `/placeholders/thumbnails/${dramaSeed.slug}-${episodeLabel}.jpg`,
          hlsPath: `placeholders/${dramaSeed.slug}/episode-${episodeLabel}/master.m3u8`,
          durationSeconds: 90,
          isFree: true,
          status: 'ready',
        };

        episodeOperations.push({
          updateOne: {
            filter: { dramaId: drama._id, episodeNumber },
            update: { $set: { ...episodeValues, dramaId: drama._id, episodeNumber } },
            upsert: true,
          },
        });
      }
    }

    await EpisodeModel.bulkWrite(episodeOperations);
    console.info(`Seeded ${categorySeeds.length} categories, ${dramaSeeds.length} dramas, and ${episodeOperations.length} episodes.`);
  } finally {
    await disconnect();
  }
}

/** Refuses to seed a production database before opening a connection. */
function assertSeedAllowed(nodeEnv) {
  if (String(nodeEnv || '').toLowerCase() === 'production') {
    throw new Error('The catalogue seed script cannot run in production.');
  }
}

/** Reports seed failure without printing database configuration. */
function reportSeedFailure(error) {
  console.error(`Seed failed: ${error && error.name ? error.name : 'Error'}`);
  process.exitCode = 1;
}

if (require.main === module) {
  seedDatabase().catch(reportSeedFailure);
}

module.exports = {
  EPISODES_PER_DRAMA,
  assertSeedAllowed,
  categorySeeds,
  dramaSeeds,
  seedDatabase,
};
