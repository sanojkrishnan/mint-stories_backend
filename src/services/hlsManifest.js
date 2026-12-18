const fs = require('node:fs/promises');
const path = require('node:path');
const { HLS_VARIANTS } = require('../config/videoQuality');

// Read encoder output so Auto knows the real orientation and dimensions.
async function writeMaster(directory) {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:6', '#EXT-X-INDEPENDENT-SEGMENTS'];
  for (const { name, height, bandwidth } of HLS_VARIANTS) {
    const descriptor = path.join(directory, name, 'variant.m3u8');
    const metadata = await fs.readFile(descriptor, 'utf8');
    const dimensions = /RESOLUTION=(\d+)x(\d+)/.exec(metadata);
    if (!dimensions || Math.min(Number(dimensions[1]), Number(dimensions[2])) !== height) {
      throw new Error('Unexpected HLS rendition dimensions.');
    }
    await fs.unlink(descriptor);
    const rate = Math.ceil((bandwidth + 96000) * 1.15);
    lines.push('#EXT-X-STREAM-INF:BANDWIDTH=' + rate + ',' + dimensions[0], name + '/index.m3u8');
  }
  await fs.writeFile(path.join(directory, 'master.m3u8'), lines.join('\n') + '\n');
}

// Check every advertised rendition and segment before publishing a replacement.
async function validateRenditions(directory) {
  const master = await fs.readFile(path.join(directory, 'master.m3u8'), 'utf8');
  const entries = master.split(/\r?\n/).filter(line => line && !line.startsWith('#'));
  const names = [];
  for (const { name } of HLS_VARIANTS) {
    if (!entries.includes(name + '/index.m3u8')) continue;
    const folder = path.join(directory, name);
    const playlist = await fs.readFile(path.join(folder, 'index.m3u8'), 'utf8');
    const segments = playlist.split(/\r?\n/).filter(line => line && !line.startsWith('#'));
    if (!segments.length || !playlist.includes('#EXT-X-ENDLIST')) throw new Error('Incomplete HLS playlist.');
    for (const file of segments) {
      if (!/^\d+\.ts$/.test(file) || !(await fs.stat(path.join(folder, file))).size) {
        throw new Error('Invalid HLS segment.');
      }
    }
    names.push(name);
  }
  if (!names.length || names.length !== entries.length) throw new Error('Invalid HLS master.');
  return names;
}

module.exports = { writeMaster, validateRenditions };
