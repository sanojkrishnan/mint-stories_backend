const mongoose = require('mongoose');

const dramaSchema = new mongoose.Schema(
  {
    title: { type: String, required: true },
    synopsis: { type: String },
    coverUrl: { type: String },
    categoryIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Category' }],
    tags: [{ type: String }],
    language: { type: String },
    totalEpisodes: { type: Number },
    status: { type: String, enum: ['draft', 'published', 'hidden'], required: true, default: 'draft' },
    publishedAt: { type: Date },
  },
  { timestamps: true },
);

module.exports = mongoose.model('Drama', dramaSchema);
