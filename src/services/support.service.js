const SupportMessage = require('../models/SupportMessage');

// Store only the information the viewer explicitly entered.
exports.submit = async function submit({ kind, message, replyEmail }) {
  await SupportMessage.create({ kind, message, replyEmail });
};

// Keep pagination stable as new messages arrive.
exports.inbox = async function inbox(before) {
  const rows = await SupportMessage.find(before ? { _id: { $lt: before } } : {})
    .sort({ _id: -1 }).limit(21).lean();
  const items = rows.slice(0, 20);
  return { items, next: rows.length > 20 ? items.at(-1)._id : null };
};
