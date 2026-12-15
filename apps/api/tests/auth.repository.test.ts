import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

const TEST_DB = process.env.TEST_DATABASE_URL;
const skip = TEST_DB ? false : 'set TEST_DATABASE_URL to run database tests';
const SCHEMA = `test_auth_${process.pid}`;

// The search_path isolates these tests from the real tables in the same database.
process.env.DATABASE_URL = `${TEST_DB || 'postgresql://test:test@localhost:5432/test'}?options=-csearch_path%3D${SCHEMA}`;
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.JWT_SECRET = 'test';

const { db } = require('../src/config/database');
const { AuthRepository } = require('../src/repositories/auth.repository');
const { MetricsRepository } = require('../src/repositories/metrics.repository');

// Returns the failure count from the Auth Stats page and the dashboard card.
const failures = async (from?: string, to?: string) => [
  Number((await new AuthRepository().getStats(from, to)).failed_logins),
  Number((await new MetricsRepository().getSummary(from, to)).auth_failures),
];
const failuresOn = (day: string) => failures(`${day}T00:00:00Z`, `${day}T23:59:59Z`);

before(async () => {
  if (skip) return;
  await db.raw(`CREATE SCHEMA ${SCHEMA}`);
  for (const table of ['auth_events', 'api_logs', 'rate_limit_violations']) {
    await db.raw(`CREATE TABLE ${SCHEMA}.${table} (LIKE public.${table} INCLUDING DEFAULTS)`);
  }
  const events: [string, string][] = [
    ['login_failure', '2024-06-01'],
    ['login_failure', '2024-06-01'],
    ['failed_login', '2024-06-02'],
    ['login_success', '2024-06-03'],
    ['token_invalid', '2024-06-03'],
    ['token_expired', '2024-06-03'],
  ];
  await db('auth_events').insert(events.map(([event_type, day]) => ({ event_type, created_at: `${day}T10:00:00Z` })));
});

after(async () => {
  if (!skip) await db.raw(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await db.destroy();
});

test('Problem 6: both failure names are counted on both pages', { skip }, async () => {
  assert.deepEqual(await failures(), [3, 3]);
});

test('Problem 6: a day with only login_failure events is counted', { skip }, async () => {
  assert.deepEqual(await failuresOn('2024-06-01'), [2, 2]);
});

test('Problem 6: a day with only failed_login events is counted', { skip }, async () => {
  assert.deepEqual(await failuresOn('2024-06-02'), [1, 1]);
});

test('Problem 6: successes and token events are not counted as failures', { skip }, async () => {
  assert.deepEqual(await failuresOn('2024-06-03'), [0, 0]);
});

test('Problem 6: the other auth counts are unchanged', { skip }, async () => {
  const stats = await new AuthRepository().getStats();
  assert.deepEqual([stats.successful_logins, stats.token_invalid, stats.token_expired].map(Number), [1, 1, 1]);
});
