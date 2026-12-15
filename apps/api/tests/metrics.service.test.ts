import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.JWT_SECRET = 'test';

// Loaded after the env vars above because config/env validates them on import.
const redis = require('../src/config/redis').default;
const { MetricsRepository } = require('../src/repositories/metrics.repository');
const { MetricsService } = require('../src/services/metrics.service');

const service = new MetricsService();
let getSummary: ReturnType<typeof mock.fn>;
let nowSeconds: number;

beforeEach(() => {
  nowSeconds = 0;
  const store = new Map<string, { value: string; expiresAt: number }>();
  mock.method(redis, 'get', async (key: string) => {
    const entry = store.get(key);
    return entry && nowSeconds < entry.expiresAt ? entry.value : null;
  });
  mock.method(redis, 'setEx', async (key: string, ttl: number, value: string) => {
    store.set(key, { value, expiresAt: nowSeconds + ttl });
  });
  getSummary = mock.method(MetricsRepository.prototype, 'getSummary', async (from?: string, to?: string) => ({
    range: `${from}|${to}`,
  })) as any;
});

afterEach(() => mock.restoreAll());

test('Problem 9: a date range is not served the cached all-time summary', async () => {
  await service.getSummary();
  const ranged = await service.getSummary('2024-06-01', '2024-06-02');
  assert.deepEqual(ranged, { range: '2024-06-01|2024-06-02' });
});

test('Problem 9: ranges differing only in from or only in to are cached separately', async () => {
  await service.getSummary('2024-06-01', '2024-06-03');
  assert.deepEqual(await service.getSummary('2024-06-02', '2024-06-03'), { range: '2024-06-02|2024-06-03' });
  assert.deepEqual(await service.getSummary('2024-06-01', '2024-06-04'), { range: '2024-06-01|2024-06-04' });
});

test('Problem 9: repeating the same range still uses the cache', async () => {
  const first = await service.getSummary('2024-06-01', '2024-06-02');
  const second = await service.getSummary('2024-06-01', '2024-06-02');
  assert.deepEqual(second, first);
  assert.equal(getSummary.mock.callCount(), 1);
});

test('Problem 3: the summary is reused within 30 seconds and refreshed after that', async () => {
  let total = 10;
  getSummary.mock.mockImplementation(async () => ({ total_requests: total }));
  await service.getSummary();
  total = 11;

  nowSeconds = 29;
  assert.deepEqual(await service.getSummary(), { total_requests: 10 });
  nowSeconds = 30;
  assert.deepEqual(await service.getSummary(), { total_requests: 11 });
});

test('Problem 3: reading a cached summary does not extend its lifetime', async () => {
  for (nowSeconds = 0; nowSeconds <= 30; nowSeconds += 10) await service.getSummary();
  assert.equal(getSummary.mock.callCount(), 2);
});

test('Problem 3: each date range expires on its own', async () => {
  await service.getSummary('2024-06-01', '2024-06-02');
  nowSeconds = 20;
  await service.getSummary('2024-06-01', '2024-06-03');
  nowSeconds = 35;
  await service.getSummary('2024-06-01', '2024-06-03');
  assert.equal(getSummary.mock.callCount(), 2);
  await service.getSummary('2024-06-01', '2024-06-02');
  assert.equal(getSummary.mock.callCount(), 3);
});
