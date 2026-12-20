const support = require('../services/support.service');

// Confirm storage without echoing private message content.
exports.submit = async function submit(request, response) {
  const data = await support.submit(request.validatedBody, request.user);
  response.status(201).json({ success: true, data });
};

// Keep the private inbox out of HTTP caches.
exports.inbox = async function inbox(request, response) {
  const data = await support.inbox(request.validatedQuery.before);
  response.set('Cache-Control', 'no-store').json({ success: true, data });
};
