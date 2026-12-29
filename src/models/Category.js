const mongoose = require('mongoose');

const categorySchema = new mongoose.Schema({
  name: { type: String, required: true },
  slug: { type: String, required: true },
  sortOrder: { type: Number, required: true },
  isActive: { type: Boolean, required: true, default: true },
});

categorySchema.index({ slug: 1 }, { unique: true });

categorySchema.index({ isActive: 1, sortOrder: 1, name: 1, _id: 1 });
require('./adminSearch').addSearchFields(categorySchema, ['name', 'slug'], { sortOrder: 1, name: 1, _id: 1 });

module.exports = mongoose.model('Category', categorySchema);
