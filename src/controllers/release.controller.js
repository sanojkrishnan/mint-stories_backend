const releases = require('../services/release.service');
const getNextDrama = require('../services/nextDrama.service');

// Return a safe catalogue card for automatic continuation.
exports.nextDrama = async function nextDrama(request, response) {
  const data = await getNextDrama(request.validatedParams.dramaId, request.user._id);
  response.json({ success: true, data });
};

// Select across all categories for the current viewer.
exports.forYou = async function forYou(request, response) {
  const data = await getNextDrama(null, request.user._id);
  response.json({ success: true, data });
};

// Return only metadata for scrolling, leaving access checks to playback.
exports.feed = async function feed(request, response) {
  const data = await getNextDrama.feed(request.user._id, request.validatedQuery.before);
  response.set('Cache-Control', 'private, no-store');
  response.json({ success: true, data });
};

// List new content still available to viewers.
exports.list = async function list(request, response) {
  response.json({ success: true, data: await releases.list() });
};

// Persist the current device's explicit alert preference.
exports.subscribe = async function subscribe(request, response) {
  const data = await releases.subscribe(request.user._id, request.validatedBody);
  response.json({ success: true, data });
};
