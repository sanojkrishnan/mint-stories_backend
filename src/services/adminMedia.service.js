const { log, failure } = require('./activityLog.service');
const fs = require('node:fs/promises');
const { writeMaster, validateRenditions } = require('./hlsManifest');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const Episode = require('../models/Episode');
const { ApiError } = require('../middleware/errorHandler');
const { environment } = require('../config/env');
const { createStorageService } = require('./storage.service');
const bundledFfmpegPath = require('ffmpeg-static');

const { createWatermark, watermarkFilter } = require('./videoWatermark');
const { HLS_VARIANTS } = require('../config/videoQuality');

/** Creates episode upload and HLS transcoding operations. */
function createAdminMediaService({
  EpisodeModel = Episode,
  storageService = createStorageService(),
  transcoder = transcodeToHls,
  ffmpegPath = environment.ffmpegPath,
} = {}) {
  /** Transcodes an uploaded source, stores HLS renditions, and marks the episode ready. */
  async function uploadEpisode(episodeId, upload) {
    void log('media.upload.started');
    const workDirectory = path.dirname(upload.path);

    try {
      const episode = await EpisodeModel.findById(episodeId);
      if (!episode) {
        throw new ApiError('Episode was not found.', 404, 'NOT_FOUND');
      }
      // Keep the current video playable until a replacement is fully stored.
      const outputDirectory = path.join(workDirectory, 'hls');
      const storagePrefix = 'episodes/' + episode._id + '/' + randomUUID();
      const useBundled = environment.nodeEnv === 'development' && bundledFfmpegPath;
      const executable = useBundled || ffmpegPath || bundledFfmpegPath || 'ffmpeg';
      const durationSeconds = await transcoder(upload.path, outputDirectory, executable);
      const qualities = await validateRenditions(outputDirectory);
      await storageService.uploadDirectory(outputDirectory, storagePrefix);
      const changes = { hlsPath: storagePrefix + '/master.m3u8', status: 'ready', qualities };
      const filename = randomUUID() + '.jpg';
      await storageService.uploadFile(path.join(workDirectory, 'thumbnail.jpg'), 'covers/' + filename);
      changes.thumbnailUrl = '/api/v1/covers/' + filename;
      if (durationSeconds) changes.durationSeconds = durationSeconds;
      const updatedEpisode = await EpisodeModel.findByIdAndUpdate(episodeId, {
        $set: changes,
      }, { new: true, runValidators: true });
      if (EpisodeModel === Episode && !episode.hlsPath) {
        await require('./release.service').publish(updatedEpisode, true);
      }
      void log('media.upload.complete');
      return updatedEpisode;
    } catch (error) {
      void failure('media.upload.failed', error);
      if (error instanceof ApiError) {
        throw error;
      }
      throw new ApiError('Video processing or storage failed.', 502, 'VIDEO_PROCESSING_FAILED');
    } finally {
      await fs.rm(workDirectory, { recursive: true, force: true });
    }
  }

  return { uploadEpisode };
}

/** Produces aligned 144p through 1080p HLS playlists using a local FFmpeg executable. */
async function transcodeToHls(inputPath, outputDirectory, ffmpegPath) {
  await fs.mkdir(outputDirectory, { recursive: true });
  const watermark = await createWatermark(path.dirname(outputDirectory));
  for (const variant of HLS_VARIANTS) {
    // Use the short edge for vertical video and force matching segment boundaries.
    const size = variant.height;
    const scale = "scale='if(gt(iw,ih),-2," + size + ")':'if(gt(iw,ih)," + size + ",-2)'";
    const variantDirectory = path.join(outputDirectory, variant.name);
    await fs.mkdir(variantDirectory, { recursive: true });
    const playlistPath = path.join(variantDirectory, 'index.m3u8');
    const segmentPattern = path.join(variantDirectory, '%05d.ts');
    await runFfmpeg(ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', inputPath,
      '-protocol_whitelist', 'file', '-f', 'image2', '-pattern_type', 'none', '-i', watermark,
      '-filter_complex', watermarkFilter(scale, size),
      '-map', '[branded]', '-map', '0:a:0?', '-pix_fmt', 'yuv420p',
      '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', String(variant.bandwidth),
      '-maxrate', String(variant.bandwidth), '-bufsize', String(variant.bandwidth * 2),
      '-c:a', 'aac', '-b:a', '96k', '-ac', '2',
      '-force_key_frames', 'expr:gte(t,n_forced*4)', '-sc_threshold', '0',
      '-f', 'hls', '-hls_flags', 'independent_segments', '-hls_time', '4', '-hls_playlist_type', 'vod',
      '-master_pl_name', 'variant.m3u8', '-hls_segment_filename', segmentPattern, playlistPath,
    ]);
  }

  await writeMaster(outputDirectory);
  const playlist = await fs.readFile(path.join(outputDirectory, '360p', 'index.m3u8'), 'utf8');
  let duration = 0;
  for (const match of playlist.matchAll(/^#EXTINF:([\d.]+)/gm)) duration += Number(match[1]);
  if (!(duration > 0)) throw new Error('Video contains no playable segments.');
  await extractThumbnail(ffmpegPath, inputPath, path.join(path.dirname(outputDirectory), 'thumbnail.jpg'), duration);
  return Math.ceil(duration * 1000) / 1000;
}

// Extract a portrait preview outside the HLS directory without modifying the source.
async function extractThumbnail(ffmpegPath, inputPath, destination, duration) {
  await runFfmpeg(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-y', '-ss', String(Math.min(1, duration / 4)),
    '-i', inputPath, '-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,setsar=1',
    '-q:v', '3', destination,
  ]);
}

/** Executes FFmpeg with argument separation and rejects failed transcodes. */
function runFfmpeg(ffmpegPath, args) {
  /** Starts one FFmpeg process and reports a stable error on failure. */
  return new Promise((resolve, reject) => {
    // Limit input to local video containers and keep server credentials out of the child.
    const input = args.indexOf('-i');
    args.splice(input, 0, '-protocol_whitelist', 'file', '-format_whitelist',
      'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,flv,asf,ogg');
    const { PATH, SystemRoot } = global.process.env;
    const workspace = path.dirname(args[args.indexOf('-i') + 1]);
    const process = spawn(ffmpegPath, args, {
      env: { PATH, SystemRoot, TEMP: workspace, TMP: workspace, TMPDIR: workspace }, timeout: 1800000, killSignal: 'SIGKILL',
      windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    process.stderr.on('data', (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-4096);
    });
    process.once('error', reject);
    process.once('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderr}`));
      }
    });
  });
}

module.exports = { extractThumbnail, HLS_VARIANTS, createAdminMediaService, transcodeToHls };
