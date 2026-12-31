const { startLogging, log, failure } = require('./services/activityLog.service');
startLogging();
const app = require('./app');
const { scheduleDailyStats } = require('./jobs/dailyStats');
const { environment } = require('./config/env');
const { connectDatabase } = require('./config/database');

/** Logs the address after the HTTP server begins listening. */
function reportServerReady() {
  console.info('Media delivery mode', environment.media.mode);
  void log('server.listening', { media: environment.media.mode, port: environment.port });
  console.info(`API server listening on port ${environment.port}.`);
}

/** Reports database failure without preventing the health endpoint from serving. */
function reportDatabaseFailure(error) {
  console.error(`Database initialization failed: ${error && error.name ? error.name : 'Error'}`);
}

// Identify the startup operation that failed without storing connection strings.
async function initialize() {
  const stages = [
    ['database.connect', connectDatabase],
    ['guests.resume', require('./services/guestMerge.service').resumeGuestMerges],
    ['deletions.resume', require('./services/accountDeletion.service').resumeDeletions],
    ['catalogue.dates', require('./services/catalogueWindows.service').initializeReleaseDates],
    ['rewards.install', require('./services/builtinRewards.service').installRewards],
    ['search.initialize', require('./services/catalogueSearch.service').initializeSearch],
    ['analytics.schedule', scheduleDailyStats],
  ];
  for (const [stage, run] of stages) {
    try {
      await run();
      void log(stage + '.complete');
    } catch (error) {
      void failure(stage + '.failed', error);
      reportDatabaseFailure(error);
      return;
    }
  }
}

const server = app.listen(environment.port, reportServerReady);
server.once('close', () => log('server.closed'));
void initialize();
module.exports = server;
