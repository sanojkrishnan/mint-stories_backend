// Keep the encoder ladder, validation and signed variants in sync.
const variants = [
  { height: 144, bandwidth: 130000 },
  { height: 240, bandwidth: 300000 },
  { height: 360, bandwidth: 650000 },
  { height: 480, bandwidth: 1000000 },
  { height: 540, bandwidth: 1400000 },
  { height: 720, bandwidth: 2500000 },
  { height: 1080, bandwidth: 5000000 },
];

// Use the same folder names for portrait and landscape video.
const HLS_VARIANTS = variants.map(variant => ({ ...variant, name: variant.height + 'p' }));
// Expose only supported manual settings to the API.
const qualities = HLS_VARIANTS.map(variant => variant.name);

module.exports = { HLS_VARIANTS, qualities };
