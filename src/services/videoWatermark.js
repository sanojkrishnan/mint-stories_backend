const sharp = require('sharp');
const path = require('node:path');

// Outline Mint Stories once so production workers do not require installed fonts.
const lettering = [
  'M4 23V5L12 17L20 5V23',
  'M26 10V23 M26 4v.3',
  'M32 23V10 M32 16C32 8 43 7 43 15V23',
  'M50 6V19Q50 24 56 22 M47 10H55',
  'M79 7C68 0 60 12 73 14C86 16 77 28 66 21',
  'M86 6V19Q86 24 92 22 M83 10H91',
  'M101 10a6 6.5 0 1 0 .1 0',
  'M112 23V10 M112 16Q113 10 119 10',
  'M124 10V23 M124 4v.3',
  'M130 16H142C142 7 130 7 130 16C130 23 136 25 141 21',
  'M156 11C148 7 142 15 152 16C162 18 154 26 146 22',
].join(' ');

// Render one translucent image in the private upload workspace, outside the HLS tree.
async function createWatermark(workspace) {
  const filename = path.join(workspace, 'mint-stories.png');
  const image = '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="168" viewBox="0 0 160 28">' +
    '<g fill="none" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="' + lettering + '" stroke="#364153" stroke-width="5" opacity=".55"/>' +
    '<path d="' + lettering + '" stroke="#ffffff" stroke-width="3.2" opacity=".68"/></g></svg>';
  await sharp(Buffer.from(image)).png().toFile(filename);
  return filename;
}

// Scale against the short edge and repeat the still image throughout the video.
function watermarkFilter(scale, size) {
  const width = Math.max(52, Math.round(size * 0.28 / 2) * 2);
  // Stay inside the visible left edge when a tall phone crops the video to fill its screen.
  const inset = "max(W*0.04,(W-H*0.42)/2)";
  return '[0:v:0]' + scale + '[base];[1:v:0]scale=' + width + ':-2[mark];' +
    "[base][mark]overlay=x='" + inset + "':y=(H-h)/2:repeatlast=1[branded]";
}

module.exports = { createWatermark, watermarkFilter };
