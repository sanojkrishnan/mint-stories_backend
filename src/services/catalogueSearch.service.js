const Drama = require('../models/Drama');
const { candidate, populate } = require('../models/dramaSearch');
let ready = false;

// Preserve results while existing rows are indexed and avoid changing release dates.
async function initializeSearch() {
  await Drama.init();
  const missing = { $or: [{ titleKeys: null }, { tagKeys: null }] };
  for await (const drama of Drama.find(missing).select('title tags').lean().cursor()) {
    const fields = { title: drama.title, tags: drama.tags || [] };
    populate(fields);
    await Drama.updateOne({ _id: drama._id, title: drama.title, tags: drama.tags ?? null },
      { $set: { titleKeys: fields.titleKeys, tagKeys: fields.tagKeys } }, { timestamps: false });
  }
  ready = true;
}

// Keep literal search semantics even when several titles share the same fragment.
function searchConditions(model, query, expression) {
  if (!ready || model !== Drama) return [{ title: expression }, { tags: expression }];
  const key = candidate(query);
  return [{ titleKeys: key, title: expression }, { tagKeys: key, tags: expression }];
}

module.exports = { initializeSearch, searchConditions };
