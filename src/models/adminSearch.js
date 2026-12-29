const { fragments } = require('./dramaSearch');

// Generate only the fragment arrays affected by a partial update.
function indexValues(values, fields) {
  const indexed = {};
  for (const field of fields) {
    if (typeof values[field] === 'string') indexed[field + 'Keys'] = fragments([values[field]]);
  }
  return indexed;
}

// Store separate hidden indexes so a partial edit never invalidates another field.
function addSearchFields(schema, fields, order) {
  for (const field of fields) {
    const key = field + 'Keys';
    schema.add({ [key]: { type: [String], select: false, default: undefined } });
    schema.index({ [key]: 1, ...order });
  }

  // Exclude generated keys from newly created documents returned by admin routes.
  schema.set('toJSON', { transform(_document, data) {
    for (const field of fields) delete data[field + 'Keys'];
    return data;
  } });

  // Index documents created through save and insertMany.
  schema.pre('validate', function indexDocument() {
    Object.assign(this, indexValues(this, fields.filter(field => this.isModified(field))));
  });

  // Keep query-based edits and seed upserts synchronized.
  schema.pre(['findOneAndUpdate', 'updateOne'], function indexUpdate() {
    const update = this.getUpdate();
    if (this.getOptions().upsert) {
      const inserted = update.$setOnInsert ??= {};
      const inherited = fields.filter(field => !(field in (update.$set || update)) && !(field in inserted));
      Object.assign(inserted, indexValues(this.getFilter(), inherited));
    }
    for (const values of [update.$set || update, update.$setOnInsert]) {
      if (values) Object.assign(values, indexValues(values, fields));
    }
  });
}

module.exports = { addSearchFields, indexValues };
