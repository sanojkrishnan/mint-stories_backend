const app = require('./app');
const { scheduleDailyStats } = require('./jobs/dailyStats');
const { environment } = require('./config/env');
const { connectDatabase } = require('./config/database');

/** Logs the address after the HTTP server begins listening. */
function reportServerReady() {
  console.info(`API server listening on port ${environment.port}.`);
}

/** Reports database failure without preventing the health endpoint from serving. */
function reportDatabaseFailure(error) {
  console.error(`Database initialization failed: ${error && error.name ? error.name : 'Error'}`);
}

const server = app.listen(environment.port, reportServerReady);
connectDatabase().then(require('./services/guestMerge.service').resumeGuestMerges)
  .then(require('./services/accountDeletion.service').resumeDeletions)
  .then(require('./services/catalogueWindows.service').initializeReleaseDates)
  .then(require('./services/builtinRewards.service').installRewards).then(require('./services/catalogueSearch.service').initializeSearch).then(scheduleDailyStats).catch(reportDatabaseFailure);

module.exports = server;
