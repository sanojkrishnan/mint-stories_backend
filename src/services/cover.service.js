const { randomUUID } = require('node:crypto');
const sharp = require('sharp');
const { ApiError } = require('../middleware/errorHandler');

const coverPath = '/api/v1/covers/';

// Decode, normalize orientation and strip metadata before serving a cover.
async function prepareCover({ buffer, mimetype }) {
  const invalid = new ApiError('Choose a valid JPEG, PNG or WebP up to 25 megapixels.', 415, 'INVALID_COVER');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimetype)) throw invalid;
  try {
    const image = sharp(buffer, { limitInputPixels: 25000000, failOn: 'warning' });
    const { format, autoOrient } = await image.metadata();
    if (autoOrient.width * 16 !== autoOrient.height * 9) {
      throw new ApiError('Choose a 9:16 portrait image, such as 1080 x 1920.', 400, 'INVALID_COVER_RATIO');
    }
    if (mimetype !== 'image/' + format) throw invalid;
    return await image.rotate().resize(1350, 2400, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' }).jpeg({ quality: 88 }).toBuffer();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw invalid;
  }
}

// Store a stable API path without exposing private storage credentials.
function createCoverService({ DramaModel, EpisodeModel, storageService }) {
  // Preserve the previous cover until the replacement is safely stored.
  async function uploadCover(id, file) {
    const missing = new ApiError('Drama not found.', 404, 'DRAMA_NOT_FOUND');
    if (!await DramaModel.exists({ _id: id })) throw missing;
    const bytes = await prepareCover(file);
    const filename = randomUUID() + '.jpg';
    try {
      await storageService.uploadFile(bytes, 'covers/' + filename);
    } catch {
      throw new ApiError('Cover storage is unavailable. Please retry.', 503, 'STORAGE_UNAVAILABLE');
    }
    const drama = await DramaModel.findByIdAndUpdate(id,
      { $set: { coverUrl: coverPath + filename } }, { new: true, runValidators: true });
    if (!drama) throw missing;
    return drama;
  }

  // Resolve only generated cover names still attached to a drama or a published episode.
  async function getCover(filename) {
    const missing = new ApiError('Cover not found.', 404, 'COVER_NOT_FOUND');
    if (!/^[a-f0-9-]{36}\.jpg$/.test(filename)) throw missing;
    const url = coverPath + filename;
    if (!await DramaModel.exists({ coverUrl: url })) {
      const episode = await EpisodeModel.findOne({ thumbnailUrl: url, status: 'ready' });
      if (!episode || !await DramaModel.exists({ _id: episode.dramaId, status: 'published' })) throw missing;
    }
    try {
      return await storageService.getObject('covers/' + filename);
    } catch (error) {
      if (error.code === 'ENOENT' || error.name === 'NoSuchKey') throw missing;
      throw new ApiError('Cover storage is unavailable.', 503, 'STORAGE_UNAVAILABLE');
    }
  }

  return { uploadCover, getCover };
}

module.exports = { createCoverService };
