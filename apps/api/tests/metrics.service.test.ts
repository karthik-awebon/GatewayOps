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

beforeEach(() => {
  const store = new Map<string, string>();
  mock.method(redis, 'get', async (key: string) => store.get(key) ?? null);
  mock.method(redis, 'setEx', async (key: string, _ttl: number, value: string) => {
    store.set(key, value);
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
