const { recordView } = require('../services/view.service');

// Report accepted playback totals without exposing viewer identifiers.
async function reportView(request, response) {
  const data = await recordView(request.user, request.body);
  response.json({ success: true, data });
}

module.exports = { reportView };
