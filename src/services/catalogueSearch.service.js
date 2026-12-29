const Drama = require('../models/Drama');
const { candidate, populate } = require('../models/dramaSearch');
const Category = require('../models/Category');
const { Task } = require('../models/RewardTask');
const { Link } = require('../models/RewardSettings');
const { indexValues } = require('../models/adminSearch');
const fieldsByModel = new Map([[Category, ['name', 'slug']], [Task, ['title', 'url']], [Link, ['url']]]);
let ready = false;

// Backfill existing documents without changing timestamps or overwriting concurrent edits.
async function backfill(model, fields) {
  await model.init();
  const missing = fields.map(field => ({ [field]: { $type: 'string' }, [field + 'Keys']: null }));
  for await (const row of model.find({ $or: missing }).select(fields.join(' ')).lean().cursor()) {
    await model.updateOne(row, { $set: indexValues(row, fields) }, { timestamps: false });
  }
}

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
  for (const [model, fields] of fieldsByModel) await backfill(model, fields);
  ready = true;
}

// Keep literal search semantics even when several titles share the same fragment.
function searchConditions(model, query, expression) {
  if (!ready || model !== Drama) return [{ title: expression }, { tags: expression }];
  const key = candidate(query);
  return [{ titleKeys: key, title: expression }, { tagKeys: key, tags: expression }];
}

// Match literal substrings and retain complete results while legacy records are being indexed.
function adminSearch(model, query) {
  if (!query) return {};
  const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const expression = new RegExp(escapedQuery, 'i');
  if (model === Drama) return { $or: searchConditions(model, query, expression) };
  const fields = fieldsByModel.get(model);
  const key = candidate(query);
  return { $or: fields.map(field => ({
    [field]: expression, ...(ready ? { [field + 'Keys']: key } : {}),
  })) };
}

module.exports = { initializeSearch, searchConditions, adminSearch };
