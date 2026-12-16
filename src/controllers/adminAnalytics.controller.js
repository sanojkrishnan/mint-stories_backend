const { getAnalytics } = require('../services/adminAnalytics.service');

// Bind a report type without accepting model names from callers.
function analyticsHandler(report) {
  // Return only aggregate data and coverage information.
  return async function sendAnalytics(request, response) {
    const data = await getAnalytics(report, request.validatedQuery, request.validatedParams?.dramaId, request.admin.role);
    response.set('Cache-Control', 'private, no-store');
    response.json({ success: true, data });
  };
}

module.exports = { analyticsHandler };
