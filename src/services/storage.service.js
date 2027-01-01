const providers = require('../config/providers');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');
const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { environment } = require('../config/env');
const { ApiError } = require('../middleware/errorHandler');

/** Creates an object-storage adapter for Cloudflare R2's S3-compatible API. */
function createStorageService({ client, bucket = environment.r2Bucket } = {}) {
  let storageClient = client;

  /** Returns a configured R2 client, failing clearly when deployment settings are absent. */
  function getClient() {
    if (!storageClient && environment.nodeEnv === 'test') throw new ApiError('Test storage unavailable.', 503);
    if (!storageClient) {
      const settings = [
        environment.r2AccountId,
        environment.r2AccessKeyId,
        environment.r2SecretAccessKey,
        bucket,
      ];
      if (settings.some((setting) => !setting)) {
        throw new ApiError('Object storage is not configured.', 503, 'STORAGE_UNAVAILABLE');
      }
      storageClient = new S3Client({
        region: 'auto',
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        endpoint: providers.storageEndpoint(environment.r2AccountId),
        credentials: {
          accessKeyId: environment.r2AccessKeyId,
          secretAccessKey: environment.r2SecretAccessKey,
        },
      });
    }
    return storageClient;
  }

  // Allow only generated cover and HLS paths on development machines without R2.
  function localMediaPath(key) {
    if (environment.nodeEnv !== 'development' || client || (bucket && environment.r2AccountId &&
        environment.r2AccessKeyId && environment.r2SecretAccessKey)) return;
    if (/^episodes\/[a-f0-9]{24}\/[a-f0-9-]{36}\/(?:master\.m3u8|(?:144|240|360|480|540|720|1080)p\/(?:index\.m3u8|\d+\.ts))$/.test(key)) {
      return path.resolve(__dirname, '../../.local-video', key);
    }
    if (!/^covers\/[a-f0-9-]{36}\.jpg$/.test(key)) return;
    return path.resolve(__dirname, '../../.local-covers', path.basename(key));
  }

  /** Uploads a file path or validated image buffer under the supplied key. */
  async function uploadFile(source, key) {
    const body = Buffer.isBuffer(source) ? source : await fs.readFile(source);
    const local = localMediaPath(key);
    if (local) {
      await fs.mkdir(path.dirname(local), { recursive: true });
      await fs.writeFile(local, body);
      return;
    }
    const contentType = contentTypeFor(key);
    await getClient().send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    }));
  }

  /** Uploads every HLS output file under a shared R2 key prefix. */
  async function uploadDirectory(localDirectory, prefix) {
    const filePaths = await listFiles(localDirectory);
    // Bound concurrent R2 requests while publishing segments before playlists.
    async function publish(localPath) {
      const relativePath = path.relative(localDirectory, localPath).split(path.sep).join('/');
      await uploadFile(localPath, `${prefix}/${relativePath}`);
    }
    for (const extension of ['.ts', '.m3u8']) {
      const files = filePaths.filter(file => file.endsWith(extension));
      for (let start = 0; start < files.length; start += 4) {
        const results = await Promise.allSettled(files.slice(start, start + 4).map(publish));
        const failure = results.find(result => result.status === 'rejected');
        if (failure) throw failure.reason;
      }
    }
  }

  /** Retrieves an object body from R2 for signed HLS playback. */
  async function getObject(key) {
    const local = localMediaPath(key);
    if (local) return Readable.from([await fs.readFile(local)]);
    const result = await getClient().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return result.Body;
  }

  return { uploadFile, uploadDirectory, getObject };
}

/** Recursively lists file paths beneath a local HLS output directory. */
async function listFiles(directory) {
  const result = [];
  const entries = await fs.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      result.push(...await listFiles(entryPath));
    } else if (entry.isFile()) {
      result.push(entryPath);
    }
  }
  return result;
}

/** Selects a standard MIME type for HLS manifests and transport-stream segments. */
function contentTypeFor(key) {
  if (key.endsWith('.jpg')) return 'image/jpeg';
  if (key.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl';
  if (key.endsWith('.ts')) return 'video/mp2t';
  return 'application/octet-stream';
}

module.exports = { createStorageService };
