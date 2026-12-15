import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

const TEST_DB = process.env.TEST_DATABASE_URL;
const skip = TEST_DB ? false : 'set TEST_DATABASE_URL to run database tests';
const SCHEMA = `test_rate_limits_${process.pid}`;

// The search_path isolates these tests from the real tables in the same database.
process.env.DATABASE_URL = `${TEST_DB || 'postgresql://test:test@localhost:5432/test'}?options=-csearch_path%3D${SCHEMA}`;
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.JWT_SECRET = 'test';

const { db } = require('../src/config/database');
const { RateLimitsRepository } = require('../src/repositories/rateLimits.repository');

const START = Date.parse('2024-06-01T10:00:00Z');
const rpmFor = async (startMs: number, seconds: number) => {
  const from = String(startMs / 1000);
  const to = String(startMs / 1000 + seconds);
  return (await new RateLimitsRepository().getSummary(from, to)).requests_per_minute;
};

before(async () => {
  if (skip) return;
  await db.raw(`CREATE SCHEMA ${SCHEMA}`);
  await db.raw(`CREATE TABLE ${SCHEMA}.rate_limit_violations (LIKE public.rate_limit_violations INCLUDING DEFAULTS)`);
  await db('rate_limit_violations').insert({
    request_count: 1000,
    window_start: new Date(START),
    window_end: new Date(START + 30_000),
    created_at: new Date(START),
  });
});

after(async () => {
  if (!skip) await db.raw(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await db.destroy();
});

const cases: [number, number][] = [
  [1, 60000],
  [30, 2000],
  [60, 1000],
  [90, 666.67],
  [119, 504.2],
  [120, 500],
  [30 * 24 * 3600, 0.02],
];

for (const [seconds, expected] of cases) {
  test(`Problem 5: 1,000 requests in ${seconds}s is ${expected} RPM`, { skip }, async () => {
    assert.equal(await rpmFor(START, seconds), expected);
  });
}

test('Problem 5: ISO dates give the same result as Unix seconds', { skip }, async () => {
  const summary = await new RateLimitsRepository().getSummary('2024-06-01T10:00:00Z', '2024-06-01T10:01:30Z');
  assert.equal(summary.requests_per_minute, 666.67);
  assert.equal(Number(summary.total_violations), 1);
});

test('Problem 5: a window without requests is 0 RPM', { skip }, async () => {
  assert.equal(await rpmFor(START + 86_400_000, 90), 0);
});

test('Problem 5: zero-length and reversed windows are 0 RPM', { skip }, async () => {
  assert.equal(await rpmFor(START, 0), 0);
  assert.equal(await rpmFor(START, -90), 0);
});
