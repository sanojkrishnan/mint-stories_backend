const mongoose = require('mongoose');

const search = require('./dramaSearch');
const dramaSchema = new mongoose.Schema(
  {
    titleKeys: { type: [String], default: undefined, select: false },
    tagKeys: { type: [String], default: undefined, select: false },
    title: { type: String, required: true },
    synopsis: { type: String },
    coverUrl: { type: String },
    featuredCoverUrl: String,
    categoryIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Category' }],
    tags: [{ type: String }],
    language: { type: String },
    totalEpisodes: { type: Number },
    status: { type: String, enum: ['draft', 'published', 'hidden'], required: true, default: 'draft' },
    publishedAt: { type: Date },
    latestReleaseAt: Date,
  },
  { timestamps: true },
);

dramaSchema.index({ status: 1, latestReleaseAt: -1, _id: -1 });

dramaSchema.index({ status: 1, categoryIds: 1, latestReleaseAt: -1, _id: -1 });
dramaSchema.index({ status: 1, titleKeys: 1, latestReleaseAt: -1, _id: -1 });
dramaSchema.index({ status: 1, tagKeys: 1, latestReleaseAt: -1, _id: -1 });
// Admin searches can span all publication states.
dramaSchema.index({ titleKeys: 1, createdAt: -1, _id: -1 });
dramaSchema.index({ tagKeys: 1, createdAt: -1, _id: -1 });

// Exclude internal search data from newly created documents too.
dramaSchema.set('toJSON', { transform(document, data) {
  delete data.titleKeys;
  delete data.tagKeys;
  return data;
} });

// Reindex edited fields in admin updates and seed upserts.
dramaSchema.pre(['findOneAndUpdate', 'updateOne'], function indexChanges() {
  const update = this.getUpdate();
  search.populate(update.$set || update);
  if (update.$setOnInsert) search.populate(update.$setOnInsert);
});

// Initialize new titles without refreshing dates on ordinary edits.
dramaSchema.pre('validate', function initializeRelease() {
  if (this.isModified('title') || this.isModified('tags')) {
    search.populate(this);
  }
  if (this.status === 'published' && !this.latestReleaseAt) {
    this.publishedAt ??= new Date();
    this.latestReleaseAt = this.publishedAt;
  }
});

module.exports = mongoose.model('Drama', dramaSchema);
