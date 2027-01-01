import http from 'k6/http';
import { check, fail } from 'k6';
import { Trend, Counter } from 'k6/metrics';

const api = __ENV.EDGE_API;
const worker = __ENV.EDGE_ORIGIN;
const episode = __ENV.EDGE_EPISODE;
const viewers = (__ENV.EDGE_VIEWERS || '').split(',');
const local = /^http:\/\/127\.0\.0\.1:\d{1,5}$/;
const remote = /^https:\/\/[a-z0-9.-]+$/;
const approved = __ENV.APPROVED_EDGE_BENCHMARK === 'YES' && remote.test(api) && remote.test(worker);
if (!(local.test(api) && local.test(worker)) && !approved) throw Error('Only loopback is enabled');
if (!/^[a-f0-9]{24}$/.test(episode) || viewers.some(token => !token)) throw Error('Missing test fixtures');
const steps = ['authorization', 'master', 'variant', 'first_segment', 'repeat_segment', 'renewal'];
const durations = steps.map(name => new Trend(name, true));
const completed = new Counter('completed');
export const options = {
  scenarios: { playback: { executor: 'per-vu-iterations', vus: viewers.length, iterations: 1, maxDuration: '60s' } },
  noConnectionReuse: local.test(worker),
  systemTags: ['status', 'name', 'method', 'scenario'],
  thresholds: { checks: ['rate==1'], completed: ['count==' + viewers.length] },
  summaryTrendStats: ['med', 'p(95)', 'max', 'count'],
};

// Only send app credentials to the configured authorization endpoint.
function fetchStep(index, url, playbackId) {
  const auth = index === 0 || index === 5;
  const binary = index === 3 || index === 4;
  if (!auth && !url?.startsWith(worker + '/media/' + episode + '/')) fail('Unexpected media origin');
  const headers = auth ? { Authorization: 'Bearer ' + viewers[__VU - 1] } : {};
  if (playbackId) headers['X-Playback-Id'] = playbackId;
  const response = http.get(url, { redirects: 0, timeout: '8s', headers,
    tags: { name: steps[index] }, responseType: binary ? 'binary' : 'text' });
  durations[index].add(response.timings.duration);
  if (!check(response, { success: r => r.status === 200 && (binary ? new Uint8Array(r.body)[0] === 71 : !!r.body) })) {
    fail('Failed ' + steps[index]);
  }
  return response;
}

// Use a new synthetic revision for the first request and compare the immediate repeat.
export default function play() {
  const endpoint = api + '/api/v1/episodes/' + episode + '/play';
  const grant = fetchStep(0, endpoint).json('data');
  const child = fetchStep(1, grant.url).body.split('\n').find(line => line.startsWith('http'));
  const segment = fetchStep(2, child).body.split('\n').find(line => line.startsWith('http'));
  fetchStep(3, segment);
  fetchStep(4, segment);
  const renewed = fetchStep(5, endpoint, grant.playbackId).json('data');
  if (!grant.playbackId || renewed.playbackId !== grant.playbackId) fail('Unexpected renewal');
  completed.add(1);
}
