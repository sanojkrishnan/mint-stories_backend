const cron = require('node-cron');
const { refreshDailyStats } = require('../services/dailyStats.service');

// Start once after MongoDB connects and retry missed work hourly.
function scheduleDailyStats() {
  let running = false;

  // Keep startup and scheduled refreshes from overlapping.
  async function refresh() {
    if (running) return;
    running = true;
    try {
      await refreshDailyStats();
    } catch (error) {
      console.error('Daily analytics refresh failed', error.name);
    } finally {
      running = false;
    }
  }

  const job = cron.schedule('0 * * * *', refresh, { timezone: 'UTC' });
  void refresh();
  return job;
}

module.exports = { scheduleDailyStats };
