import http from 'k6/http';
import { SharedArray } from 'k6/data';
import { Trend, Counter } from 'k6/metrics';
import { check, sleep } from 'k6';

const viewers = new SharedArray('sessions', () => JSON.parse(open('./fixture.json')).viewers);
const [fixture] = new SharedArray('catalogue', () => {
  const { series, port } = JSON.parse(open('./fixture.json'));
  return [{ series, port }];
});
const origin = 'http://127.0.0.1:' + fixture.port + '/api/v1/episodes/';
const completed = new Counter('completed');
const total = new Trend('startup', true);
const steps = ['authorization', 'master', 'variant', 'segment'];
const timings = steps.map(name => new Trend(name, true));
export const options = {
  scenarios: { startup: { executor: 'per-vu-iterations', vus: 1000, iterations: 1, maxDuration: '90s' } },
  thresholds: { checks: ['rate==1'], startup: ['p(95)<3000'], completed: ['count==1000'] },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max', 'count'],
};

// Follow only locally signed paths and validate the actual transport stream.
export default function startVideo() {
  if (__ENV.MODE === 'staggered') sleep((__VU - 1) / 100);
  const start = Date.now();
  const { episode } = fixture.series[(__VU - 1) % fixture.series.length];
  let url = origin + episode + '/play';
  for (let index = 0; index < steps.length; index++) {
    if (!url || !url.startsWith(origin + episode + '/')) {
      check(url, { localUrl: () => false });
      return;
    }
    const response = http.get(url, {
      tags: { name: steps[index] }, redirects: 0, timeout: '20s',
      responseType: index === 3 ? 'binary' : 'text',
      headers: index === 0 ? { Authorization: 'Bearer ' + viewers[__VU - 1] } : {},
    });
    timings[index].add(response.timings.duration);
    const valid = check(response, { [steps[index]]: result => result.status === 200 &&
      (index === 0 ? result.json('success') === true : index === 3
        ? result.body.byteLength >= 188 && new Uint8Array(result.body)[0] === 0x47
        : result.body.startsWith('#EXTM3U')) });
    if (!valid) return;
    if (index === 0) url = response.json('data.url');
    else if (index < 3) url = response.body.split(/\r?\n/).find(line => line && !line.startsWith('#'));
  }
  completed.add(1); total.add(Date.now() - start);
}
