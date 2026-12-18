const { before, after } = require('node:test');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

// Run each analytics suite against an isolated MongoDB process.
function useAnalyticsDatabase() {
  let server;

  // Connect before issuing requests.
  before(async () => {
    server = await MongoMemoryServer.create({ binary: { version: '7.0.24' } });
    await mongoose.connect(server.getUri());
  });

  // Release the test database.
  after(async () => {
    await mongoose.disconnect();
    await server?.stop();
  });
}

module.exports = { useAnalyticsDatabase };
