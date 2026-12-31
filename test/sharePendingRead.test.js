const test = require('node:test');
const assert = require('node:assert/strict');
const { sharePendingRead } = require('../src/services/sharePendingRead');

// Share identical work while keeping filters, IDs and later refreshes independent.
test('public catalogue reads only share identical in-flight pages', async () => {
  let calls = 0;
  const read = sharePendingRead(async () => ++calls);
  assert.deepEqual(await Promise.all([
    read('first', { page: 1 }), read('first', { page: 1 }),
    read('second', { page: 1 }), read('first', { page: 2 }),
  ]), [1, 1, 2, 3]);
  assert.equal(await read('first', { page: 1 }), 4);
});

// A temporary database error must never poison subsequent refreshes.
test('failed catalogue reads can be retried', async () => {
  let attempts = 0;
  const read = sharePendingRead(async () => {
    if (++attempts === 1) throw new Error('offline');
    return 'recovered';
  });
  await assert.rejects(read(), /offline/);
  assert.equal(await read(), 'recovered');
});
