const reports = require('../services/earnings.service');

// Return the aggregate store and ad report.
exports.overview = async function overview(request, response) {
  response.json({ success: true, data: await reports.earnings(request.validatedQuery) });
};

// Return one page of series or episodes.
exports.ads = async function ads(request, response) {
  response.json({ success: true, data: await reports.adBreakdown(request.validatedQuery) });
};

// Take the recording identity exclusively from the authenticated admin session.
exports.save = async function save(request, response) {
  response.json({ success: true, data: await reports.recordAds(request.validatedBody, request.admin._id) });
};
