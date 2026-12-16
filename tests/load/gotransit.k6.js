// k6 load test GoTransit.
// Jalankan (smoke):   k6 run -e SCENARIO=smoke tests/load/gotransit.k6.js
// Load normal:        k6 run -e SCENARIO=load  -e PEAK_VUS=50 tests/load/gotransit.k6.js
// Stress / spike / soak: ganti SCENARIO=stress|spike|soak
// BASE_URL default http://localhost:3000 (Next.js proxy ke Rust :8080). Bisa langsung ke :8080.
//
// CATATAN: backend punya rate limiter per-IP (~30 req/dtk, burst 120). Dari 1 mesin semua VU
// dianggap 1 IP, jadi 429 itu PERILAKU NORMAL, bukan bug. 429 dihitung terpisah (rate_limited)
// dan tidak masuk error rate. Mode "full" geocode menyentuh Photon/Nominatim publik -> jangan
// di-load-test (lihat flag INCLUDE_EXTERNAL di bawah).
import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://localhost:3000';
const PEAK = Number(__ENV.PEAK_VUS || 50);
const INCLUDE_EXTERNAL = __ENV.INCLUDE_EXTERNAL === '1'; // default OFF
const SCENARIO = __ENV.SCENARIO || 'smoke';

const rateLimited = new Rate('rate_limited');
const realErrors = new Rate('real_errors');
const routeLatency = new Trend('route_latency', true);
const geocodeLocalLatency = new Trend('geocode_local_latency', true);

const PROFILES = {
  smoke: { executor: 'constant-vus', vus: 2, duration: '30s' },
  load: {
    executor: 'ramping-vus',
    stages: [
      { duration: '1m', target: PEAK },
      { duration: '5m', target: PEAK },
      { duration: '1m', target: 0 },
    ],
  },
  stress: {
    executor: 'ramping-vus',
    stages: [
      { duration: '2m', target: PEAK },
      { duration: '2m', target: PEAK * 2 },
      { duration: '2m', target: PEAK * 4 },
      { duration: '2m', target: 0 },
    ],
  },
  spike: {
    executor: 'ramping-vus',
    stages: [
      { duration: '30s', target: 5 },
      { duration: '15s', target: PEAK * 5 },
      { duration: '1m', target: PEAK * 5 },
      { duration: '15s', target: 5 },
      { duration: '1m', target: 5 },
    ],
  },
  soak: { executor: 'constant-vus', vus: Math.max(5, Math.floor(PEAK / 3)), duration: '1h' },
};

export const options = {
  scenarios: { main: PROFILES[SCENARIO] },
  thresholds: {
    // Hanya endpoint lokal (tanpa API publik).
    'http_req_duration{ep:geocode_local}': ['p(95)<300', 'p(99)<600'],
    'http_req_duration{ep:route}': ['p(95)<800', 'p(99)<1500'],
    'http_req_duration{ep:meta}': ['p(95)<100'],
    real_errors: ['rate<0.01'], // error 5xx / body salah < 1%
  },
};

const QUERIES = ['blok m', 'pamulang', 'bintaro', 'jalan sudirman', 'stasiun manggarai', 'ciputat', 'kemang', 'bekasi'];
const PAIRS = [
  [
    { label: 'Blok M', lat: -6.2442, lon: 106.8012, stop_id: null },
    { label: 'Monas', lat: -6.1754, lon: 106.8272, stop_id: null },
  ],
  [
    { label: 'Pamulang', lat: -6.3426, lon: 106.7347, stop_id: null },
    { label: 'Univ Pancasila', lat: -6.3393, lon: 106.8323, stop_id: null },
  ],
  [
    { label: 'Cipayung Ciputat', lat: -6.322, lon: 106.747, stop_id: null },
    { label: 'Selong', lat: -6.238, lon: 106.803, stop_id: null },
  ],
];

function track(res, tag) {
  if (res.status === 429) {
    rateLimited.add(1);
    return;
  }
  rateLimited.add(0);
  realErrors.add(res.status >= 500 || res.status === 0);
  return tag;
}

export default function () {
  group('meta', () => {
    const r = http.get(`${BASE}/api/meta`, { tags: { ep: 'meta' } });
    track(r, 'meta');
    check(r, { 'meta ok/429': (x) => x.status === 200 || x.status === 429 });
  });

  group('geocode local (FTS5)', () => {
    const q = QUERIES[Math.floor(Math.random() * QUERIES.length)];
    const r = http.get(`${BASE}/api/geocode?q=${encodeURIComponent(q)}&mode=local`, { tags: { ep: 'geocode_local' } });
    if (track(r, 'geocode')) {
      geocodeLocalLatency.add(r.timings.duration);
      check(r, { 'geocode 200': (x) => x.status === 200, 'geocode ada hasil': (x) => (x.json('results') || []).length > 0 });
    }
  });

  if (INCLUDE_EXTERNAL) {
    // BERISIKO: memukul Photon/Nominatim publik. Hanya 1-2 VU, jangan dinaikkan.
    http.get(`${BASE}/api/geocode?q=monas&mode=full`, { tags: { ep: 'geocode_full' } });
  }

  group('route', () => {
    const [origin, dest] = PAIRS[Math.floor(Math.random() * PAIRS.length)];
    const body = JSON.stringify({
      origin,
      dest,
      depart_time: '10:00',
      day_type: 'weekday',
      period: 'auto',
      use_integration: true,
      prefer_ojol_short_walk: false,
      max_routes: 3,
    });
    const r = http.post(`${BASE}/api/route`, body, {
      headers: { 'Content-Type': 'application/json' },
      tags: { ep: 'route' },
    });
    if (track(r, 'route')) {
      routeLatency.add(r.timings.duration);
      check(r, { 'route 200': (x) => x.status === 200, 'route ada opsi': (x) => (x.json('routes') || []).length > 0 });
    }
  });

  sleep(1 + Math.random() * 2); // think time
}
