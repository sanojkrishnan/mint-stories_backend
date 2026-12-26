const social = require('../services/social.service');

// Return the player's initial state.
async function getSocialState(request, response) {
  const data = await social.getSocialState(request.validatedParams.episodeId, request.user, request.method === 'POST');
  response.json({ success: true, data });
}

// Map PUT and DELETE to explicit like states.
async function setLike(request, response) {
  const data = await social.setLike(request.validatedParams.episodeId, request.user._id, request.method === 'PUT');
  response.json({ success: true, data });
}

// Return one page of comments.
async function listComments(request, response) {
  const data = await social.listComments(request.validatedParams.episodeId, request.validatedQuery.before);
  response.json({ success: true, data });
}

// Return the posted comment to its author.
async function addComment(request, response) {
  const data = await social.addComment(request.validatedParams.episodeId, request.user, request.validatedBody.text);
  response.status(201).json({ success: true, data });
}

// Acknowledge a native share without exposing viewer details.
async function recordShare(request, response) {
  if (request.get('DNT') !== '1') {
    const { shareCount } = await social.recordShare(request.validatedParams.episodeId, request.user._id);
    response.set('X-Series-Shares', String(shareCount));
  }
  response.status(204).end();
}

module.exports = { getSocialState, setLike, listComments, addComment, recordShare };
