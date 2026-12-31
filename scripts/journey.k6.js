import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import { Trend, Rate } from 'k6/metrics';

const smoke = __ENV.MODE === 'smoke';
const viewers = new SharedArray('sessions', () => JSON.parse(open('./fixture.json')).viewers);
const { series, port, admin } = JSON.parse(open('./fixture.json', 't'), (key, value) => key === 'viewers' ? undefined : value);
const routes = ['home', 'categories', 'search', 'trending', 'detail', 'episodes', 'access', 'play',
  'social', 'like', 'save', 'library', 'history', 'profile', 'rewards', 'vip',
  'adminSession', 'adminSeries', 'adminRewards', 'overview', 'earnings', 'notifications', 'progress'];
const duration = routes.map(name => new Trend('route_' + name, true));
const errors = routes.map(name => new Rate('failed_' + name));
export const options = {
  scenarios: {
    viewers: smoke ? { executor: 'per-vu-iterations', vus: 2, iterations: 1 } : {
      executor: 'ramping-vus', startVUs: 1, stages: [
        { duration: '30s', target: 1000 }, { duration: '45s', target: 1000 }, { duration: '10s', target: 0 },
      ], gracefulRampDown: '15s',
    },
    admins: { executor: 'constant-vus', vus: smoke ? 1 : 2, duration: smoke ? '1s' : '85s', exec: 'dashboard' },
  },
  thresholds: { http_req_failed: ['rate<0.01'], checks: ['rate>0.99'], http_req_duration: ['p(95)<1000'] },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max', 'count'],
};

// Verify the API envelope as well as HTTP status on each request.
function request(index, path, method = 'GET', body, csrf) {
  const name = routes[index];
  const headers = index >= 16 && index <= 20 ? { 'X-Mint-Admin': '1', Cookie: 'mint-admin=' + admin }
    : { Authorization: 'Bearer ' + viewers[(__VU - 1) % viewers.length] };
  if (csrf) headers['X-CSRF-Token'] = csrf;
  if (body) headers['Content-Type'] = 'application/json';
  const result = http.request(method, 'http://127.0.0.1:' + port + '/api/v1' + path, JSON.stringify(body),
    { headers, tags: { name }, timeout: '10s', redirects: 0 });
  const valid = check(result, { [name]: response => response.status >= 200 && response.status < 300 &&
    response.json('success') === true });
  duration[index].add(result.timings.duration);
  errors[index].add(!valid);
  if (!valid && smoke) console.error(name, result.status, result.body?.slice(0, 100));
  if (!smoke) sleep(1 + Math.random() * 2);
  if (index === 16 && valid) return result.json("data.csrfToken");
}

// Exercise a complete viewing journey with human pacing.
export default function viewer() {
  const { id, episode } = series[(__VU + __ITER) % series.length];
  const drama = '/dramas/' + id;
  const video = '/episodes/' + episode;
  request(0, '/home');
  request(1, '/categories');
  request(2, '/search?q=Mystery');
  request(3, '/home/trending');
  request(4, drama);
  request(5, drama + '/episodes');
  request(6, '/rewards/series/' + id + '/access');
  request(7, video + '/play');
  request(8, video + '/social');
  request(9, video + '/like', 'PUT');
  request(10, '/favorites/' + id, 'POST');
  request(11, '/me/favorites');
  request(22, '/history', 'PUT', { dramaId: id, lastEpisodeNumber: 1, positionSeconds: 12 });
  request(21, '/me/notifications');
  request(12, '/me/history');
  request(13, '/me');
  request(14, '/rewards');
  request(15, '/rewards/vip');
}

// Keep admin reads active throughout viewer traffic.
export function dashboard() {
  const csrf = request(16, '/admin/session');
  request(17, '/admin/dramas', 'GET', null, csrf);
  request(18, '/admin/rewards', 'GET', null, csrf);
  request(19, '/admin/analytics/overview', 'GET', null, csrf);
  request(20, '/admin/analytics/earnings', 'GET', null, csrf);
  sleep(1);
}
