const mongoose = require('mongoose');
const { environment } = require('./env');

/** Connects Mongoose to the configured MongoDB instance. */
function connectDatabase() {
  return mongoose.connect(environment.mongoUri, {
    serverSelectionTimeoutMS: environment.mongoConnectTimeoutMs,
    ...(environment.nodeEnv === 'production' ? { tls: true } : {}),
  });
}

module.exports = { connectDatabase };
