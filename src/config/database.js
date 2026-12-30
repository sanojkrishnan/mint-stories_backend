const mongoose = require('mongoose');
const { environment } = require('./env');

/** Connects Mongoose to the configured MongoDB instance. */
function connectDatabase() {
  const { log, failure } = require('../services/activityLog.service');
  mongoose.connection.on('disconnected', () => log('database.disconnected', { level: 'warn' }));
  mongoose.connection.on('reconnected', () => log('database.reconnected'));
  mongoose.connection.on('error', error => failure('database.error', error));
  return mongoose.connect(environment.mongoUri, {
    serverSelectionTimeoutMS: environment.mongoConnectTimeoutMs,
    ...(environment.nodeEnv === 'production' ? { tls: true } : {}),
  });
}

module.exports = { connectDatabase };
