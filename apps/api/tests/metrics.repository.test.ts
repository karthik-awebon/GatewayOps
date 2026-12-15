import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

const TEST_DB = process.env.TEST_DATABASE_URL;
const skip = TEST_DB ? false : 'set TEST_DATABASE_URL to run database tests';
const SCHEMA = `test_metrics_${process.pid}`;
const SERVICE_ID = '650e8400-e29b-41d4-a716-446655440001';
const USER_ID = '550e8400-e29b-41d4-a716-446655440001';

// The search_path isolates these tests from the real tables in the same database.
process.env.DATABASE_URL = `${TEST_DB || 'postgresql://test:test@localhost:5432/test'}?options=-csearch_path%3D${SCHEMA}`;
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.JWT_SECRET = 'test';

const { db } = require('../src/config/database');
const { MetricsRepository } = require('../src/repositories/metrics.repository');
const repo = new MetricsRepository();

before(async () => {
  if (skip) return;
  await db.raw(`CREATE SCHEMA ${SCHEMA}`);
  for (const table of ['api_logs', 'auth_events', 'rate_limit_violations']) {
    await db.raw(`CREATE TABLE ${SCHEMA}.${table} (LIKE public.${table} INCLUDING DEFAULTS)`);
  }
  const log = (status_code: number, created_at: string, user_id: string | null = USER_ID) => ({
    service_id: SERVICE_ID, user_id, endpoint: '/api/users', method: 'GET', status_code, latency_ms: 100, created_at,
  });
  await db('api_logs').insert([
    log(200, '2024-06-01T10:00:00Z'),
    log(404, '2024-06-01T11:00:00Z'),
    log(200, '2024-06-02T10:00:00Z', null),
    log(500, '2024-06-03T10:00:00Z'),
  ]);
  await db('auth_events').insert({ event_type: 'login_failure', created_at: '2024-06-01T10:00:00Z' });
  await db('rate_limit_violations').insert({
    request_count: 150,
    window_start: '2024-06-01T10:00:00Z',
    window_end: '2024-06-01T11:00:00Z',
    created_at: '2024-06-01T11:00:00Z',
  });
});

after(async () => {
  if (!skip) await db.raw(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await db.destroy();
});

test('Problem 1: totals count each log once, as numbers, including logs without a user', { skip }, async () => {
  assert.deepEqual(await repo.getSummary(), {
    total_requests: 4,
    failed_requests: 2,
    success_rate: 50,
    auth_failures: 1,
    avg_response_time: 100,
    rate_limit_violations: 1,
  });
});

test('Problem 1: a date range counts only the logs inside it', { skip }, async () => {
  const summary = await repo.getSummary('2024-06-01T00:00:00Z', '2024-06-02T23:59:59Z');
  assert.equal(summary.total_requests, 3);
  assert.equal(summary.failed_requests, 1);
});

test('Problem 1: an empty range returns numeric zeros', { skip }, async () => {
  assert.deepEqual(await repo.getSummary('2020-01-01T00:00:00Z', '2020-01-02T00:00:00Z'), {
    total_requests: 0,
    failed_requests: 0,
    success_rate: 100,
    auth_failures: 0,
    avg_response_time: 0,
    rate_limit_violations: 0,
  });
});
