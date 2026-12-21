const fs = require('node:fs/promises');
const { mediaWorkspace } = require('../config/mediaWorkspace');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const multer = require('multer');
const { ApiError } = require('./errorHandler');

const { environment } = require('../config/env');
const MAX_VIDEO_BYTES = environment.maxVideoBytes;

/** Creates a Multer middleware that accepts one video into a unique temp directory. */
function createVideoUploadMiddleware() {
  const parser = multer({
    storage: multer.diskStorage({
      /** Assigns the per-request temporary directory created by the wrapper. */
      destination(request, _file, callback) {
        callback(null, request.videoTempDirectory);
      },
      /** Uses a random local name instead of trusting the uploaded filename. */
      filename(_request, file, callback) {
        const extension = path.extname(file.originalname).slice(0, 12);
        callback(null, `${randomUUID()}${extension}`);
      },
    }),
    limits: { fileSize: MAX_VIDEO_BYTES, files: 1, fields: 0, parts: 2 },
    /** Rejects uploads whose declared MIME type is not a video type. */
    fileFilter(_request, file, callback) {
      if (!file.mimetype || !file.mimetype.startsWith('video/')) {
        callback(new ApiError('A video file is required.', 400, 'INVALID_UPLOAD'));
        return;
      }
      callback(null, true);
    },
  }).single('video');

  /** Creates isolated temp storage, runs Multer, and normalizes upload errors. */
  async function uploadVideo(request, response, next) {
    try {
      request.videoTempDirectory = await fs.mkdtemp(path.join(await mediaWorkspace(), 'mint-video-upload-'));
    } catch (_error) {
      next(new ApiError('Video processing workspace is unavailable.', 503, 'UPLOAD_UNAVAILABLE'));
      return;
    }

    parser(request, response, async (error) => {
      if (error) {
        await fs.rm(request.videoTempDirectory, { recursive: true, force: true });
        if (error instanceof ApiError) {
          next(error);
          return;
        }
        if (error.code === 'LIMIT_FILE_SIZE') {
          next(new ApiError('Video exceeds the ' + MAX_VIDEO_BYTES / (1024 * 1024) + ' MiB upload limit.', 413, 'UPLOAD_TOO_LARGE'));
          return;
        }
        next(new ApiError('Video upload is invalid.', 400, 'INVALID_UPLOAD'));
        return;
      }
      next();
    });
  }

  return uploadVideo;
}

module.exports = { createVideoUploadMiddleware, MAX_VIDEO_BYTES };
