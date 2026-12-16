const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createReadStream } = require('node:fs');
const { mkdtemp, mkdir, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');
const { environment } = require('../src/config/env');
const { connectDatabase } = require('../src/config/database');
const { createApp } = require('../src/app');
const { createStorageService } = require('../src/services/storage.service');
const { dramaSeeds, EPISODES_PER_DRAMA } = require('./seed');

const run = promisify(execFile);
const duration = 90;

// Generate a numbered portrait video with a moving clock and a short tone every second.
async function makeEpisode(directory, number) {
  const folder = path.join(directory, String(number));
  await mkdir(path.join(folder, 'preview'), { recursive: true });
  const font = process.platform === 'win32' ? "fontfile='C\\:/Windows/Fonts/arial.ttf'" : 'font=Sans';
  const text = 'drawtext=' + font + ':fontcolor=0xffffff:x=(w-tw)/2:';
  const filters = [
    text + "fontsize=18:y=180:text='MINT STORIES'",
    text + "fontsize=38:y=230:text='Episode " + number + "'",
    text + "fontsize=26:y=310:text='%{eif\\:t\\:d} / 90 s'",
    'drawbox=x=30:y=380:w=300:h=6:color=0xffffff:t=fill',
    'drawtext=' + font + ":fontcolor=0x3b82f6:fontsize=32:y=366:x=20+300*t/90:text='●'",
  ];
  await run(require('ffmpeg-static') || environment.ffmpegPath || 'ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-f', 'lavfi', '-i', 'color=c=0x364153:s=360x640:r=12',
    '-f', 'lavfi', '-i', 'sine=frequency=' + (260 + number * 32) + ':sample_rate=44100',
    '-t', String(duration), '-vf', filters.join(','),
    '-af', "volume='if(lt(mod(t,1),0.08),0.35,0)':eval=frame",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '2', '-pix_fmt', 'yuv420p',
    '-g', '24', '-c:a', 'aac', '-b:a', '64k',
    '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod',
    path.join(folder, 'preview', 'index.m3u8'),
  ], { windowsHide: true });
  await writeFile(path.join(folder, 'master.m3u8'),
    '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=450000,RESOLUTION=360x640\npreview/index.m3u8\n');
}

// Map only the exact catalogue seed prefixes to locally generated HLS files.
function demoStorage(directory) {
  const storage = createStorageService();
  const prefixes = new Map();
  for (const drama of dramaSeeds) {
    for (let number = 1; number <= EPISODES_PER_DRAMA; number++) {
      const label = String(number).padStart(2, '0');
      prefixes.set('placeholders/' + drama.slug + '/episode-' + label, String(number));
    }
  }

  // Keep actual uploaded media on the configured storage service.
  async function getObject(key) {
    const match = /^(placeholders\/[^/]+\/episode-\d+)\/(master\.m3u8|preview\/(?:index\.m3u8|index\d+\.ts))$/.exec(key);
    const number = match && prefixes.get(match[1]);
    if (!number) return storage.getObject(key);
    return createReadStream(path.join(directory, number, match[2]));
  }

  return { ...storage, getObject };
}

// Run the normal API with local sample videos instead of missing placeholder files.
async function main() {
  if (environment.nodeEnv !== 'development') throw new Error('Demo playback requires development mode.');
  const directory = await mkdtemp(path.join(tmpdir(), 'mint-demo-'));
  try {
    console.info('Preparing sample episodes...');
    for (let number = 1; number <= EPISODES_PER_DRAMA; number++) {
      await makeEpisode(directory, number);
      console.info('Prepared episode ' + number);
    }
    await connectDatabase();
    const app = createApp({ storageService: demoStorage(directory) });
    const { once } = require('node:events');
    const server = app.listen(environment.port);

    // Close the HTTP server before removing the temporary media.
    function stop() {
      server.close();
    }

    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    await once(server, 'listening');
    console.info('Demo API ready on port ' + environment.port + '. Press Ctrl+C to stop.');
    await once(server, 'close');
  } finally {
    await mongoose.disconnect();
    await rm(directory, { recursive: true, force: true });
  }
}

// Report startup failures without printing database or storage credentials.
function reportFailure(error) {
  console.error(error.code === 'EADDRINUSE' ? 'Stop the normal backend before starting demo playback.'
    : 'Demo startup failed: ' + (error.code || error.name));
  process.exitCode = 1;
}

if (require.main === module) main().catch(reportFailure);

module.exports = { makeEpisode, demoStorage };
