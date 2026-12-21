// Default store offers and task seeds. Existing admin overrides remain authoritative.
const products = [
  { id: 'mint_coins_100', coins: 100, price: 100 },
  { id: 'mint_coins_500', coins: 500, price: 500 },
  { id: 'mint_vip_weekly', title: 'Weekly', days: 7, price: 600 },
  { id: 'mint_vip_monthly', title: 'Monthly', days: 30, price: 1200 },
  { id: 'mint_vip_yearly', title: 'Yearly', days: 365, price: 10100 },
];
const week = 7 * 86400000;
const weekly = products.find(product => product.id === 'mint_vip_weekly');
const welcome = { ...weekly, id: 'mint_vip_weekly_welcome', price: 399 };

const payouts = [10, 10, 20, 20, 25, 30, 50];
const definitions = [
  ...payouts.map((coins, index) => ['day' + (index + 1), 'Daily check-in ' + (index + 1), coins, 'checkin']),
  ['bonus', 'Watch a bonus ad', 30, 'ad'],
  ['telegram', 'Join our Telegram channel', 30],
  ['video', 'Watch rewarded videos', 20, 'ad'],
  ['facebook', 'Follow Mint Stories on Facebook', 20],
  ['youtube', 'Subscribe to Mint Stories on YouTube', 20],
  ['instagram', 'Follow Mint Stories on Instagram', 20],
  ['invite', 'Invite friends today', 500],
  ['share', 'Share Mint Stories with friends', 30],
];

module.exports = {
  products, week, weekly, welcome, definitions,
  streakDays: payouts.length,
  guestPreviews: 10,
  freeEpisodes: 10,
  price: 20,
  signupCoins: 100,
  feedbackCoins: 20,
  dailyVideos: 30,
  socialCooldownMs: 120000,
  socialCoins: 4,
  socialLimit: 8,
};
