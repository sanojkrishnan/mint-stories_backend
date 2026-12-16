const mongoose = require('mongoose');
const { environment } = require('./env');

/** Connects Mongoose to the configured MongoDB instance. */
function connectDatabase() {
  return mongoose.connect(environment.mongoUri, { serverSelectionTimeoutMS: 5000 });
}

module.exports = { connectDatabase };
