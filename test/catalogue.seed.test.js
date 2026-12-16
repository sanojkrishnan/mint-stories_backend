const assert = require('node:assert/strict');
const test = require('node:test');
const {
  EPISODES_PER_DRAMA,
  assertSeedAllowed,
  categorySeeds,
  dramaSeeds,
} = require('../scripts/seed');

/** Verifies the seed fixture has three categories and five ten-episode dramas. */
test('catalogue seed defines three categories, five dramas, and fifty episodes', () => {
  assert.equal(categorySeeds.length, 3);
  assert.equal(dramaSeeds.length, 5);
  assert.equal(dramaSeeds.length * EPISODES_PER_DRAMA, 50);
  for (const drama of dramaSeeds) {
    let categoryExists = false;
    for (const category of categorySeeds) {
      if (category.slug === drama.categorySlug) {
        categoryExists = true;
        break;
      }
    }
    assert.equal(categoryExists, true);
  }
});

/** Verifies the seed safety guard rejects production before connecting. */
test('catalogue seed refuses production environments', () => {
  assert.throws(
    () => assertSeedAllowed('production'),
    /cannot run in production/,
  );
  assert.doesNotThrow(() => assertSeedAllowed('test'));
});
