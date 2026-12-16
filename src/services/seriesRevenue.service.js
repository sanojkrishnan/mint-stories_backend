const SeriesRevenue = require('../models/SeriesRevenue');

// Keep reconciled daily net amounts separate by currency and exclude unverified rows.
async function getSeriesRevenue(dramaId, { from, to }) {
  const rows = await SeriesRevenue.find({
    dramaId, day: { $gte: from, $lt: to }, verifiedAt: { $type: 'date', $lte: new Date() },
  }).lean();
  const currencies = new Map();
  for (const row of rows) {
    const { currency, freeMinor, paidMinor } = row;
    const totals = currencies.get(currency) || { currency, days: 0, freeMinor: 0, paidMinor: 0, totalMinor: 0 };
    totals.days++;
    totals.freeMinor += freeMinor;
    totals.paidMinor += paidMinor;
    totals.totalMinor = totals.freeMinor + totals.paidMinor;
    currencies.set(currency, totals);
  }
  return [...currencies.values()];
}

module.exports = { getSeriesRevenue };
