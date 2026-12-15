import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

const TEST_DB = process.env.TEST_DATABASE_URL;
const skip = TEST_DB ? false : 'set TEST_DATABASE_URL to run database tests';
const SCHEMA = `test_logs_${process.pid}`;

// The search_path isolates these tests from the real tables in the same database.
process.env.DATABASE_URL = `${TEST_DB || 'postgresql://test:test@localhost:5432/test'}?options=-csearch_path%3D${SCHEMA}`;
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.JWT_SECRET = 'test';

const { db } = require('../src/config/database');
const { LogsRepository } = require('../src/repositories/logs.repository');
const repo = new LogsRepository();

const SERVICES: Record<string, string> = {
  '650e8400-e29b-41d4-a716-446655440001': 'User Service',
  '650e8400-e29b-41d4-a716-446655440003': 'Payment Service',
};
const ORPHAN_ID = '650e8400-e29b-41d4-a716-446655449999';

const log = (service_id: string, endpoint: string, created_at: Date) => ({
  service_id, endpoint, method: 'GET', status_code: 200, latency_ms: 100, created_at,
});

before(async () => {
  if (skip) return;
  await db.raw(`CREATE SCHEMA ${SCHEMA}`);
  for (const table of ['api_logs', 'services']) {
    await db.raw(`CREATE TABLE ${SCHEMA}.${table} (LIKE public.${table} INCLUDING DEFAULTS)`);
  }
  await db('services').insert(
    Object.entries(SERVICES).map(([id, name]) => ({ id, name, slug: name.toLowerCase().replace(' ', '-') })),
  );
  const ids = Object.keys(SERVICES);
  const start = Date.parse('2024-06-01T10:00:00Z');
  await db('api_logs').insert([
    ...Array.from({ length: 300 }, (_, i) => log(ids[i % 2], '/api/users', new Date(start + i * 1000))),
    ...Array.from({ length: 5 }, () => log(ORPHAN_ID, '/api/orphan', new Date(start))),
  ]);
});

after(async () => {
  if (!skip) await db.raw(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await db.destroy();
});

const countQueries = async (limit: number) => {
  let queries = 0;
  const onQuery = () => queries++;
  db.on('query', onQuery);
  const { logs } = await repo.findAll({ page: 1, limit });
  db.removeListener('query', onQuery);
  assert.equal(logs.length, limit);
  return queries;
};

test('Problem 7: the number of queries does not grow with the page size', { skip }, async () => {
  assert.equal(await countQueries(1), 2);
  assert.equal(await countQueries(100), 2);
});

test('Problem 7: each log has its own id and the right service name', { skip }, async () => {
  const { logs } = await repo.findAll({ page: 1, limit: 100 });
  for (const row of logs) assert.equal(row.service_name, SERVICES[row.service_id]);
  assert.equal(new Set(logs.map((row: any) => row.id)).size, 100);
});

test('Problem 7: service, date and search filters still work with the join', { skip }, async () => {
  const { logs, meta } = await repo.findAll({
    page: 1, limit: 10, service: 'payment-service', search: 'users', from: '2024-06-01', to: '2024-06-02',
  });
  assert.equal(Number(meta.total), 150);
  assert.equal(logs.length, 10);
  assert.ok(logs.every((row: any) => row.service_name === 'Payment Service'));
});

test('Problem 7: a log whose service is missing is still returned', { skip }, async () => {
  const { logs, meta } = await repo.findAll({ page: 1, limit: 2, search: 'orphan' });
  assert.equal(Number(meta.total), 5);
  assert.equal(logs.length, 2);
  assert.equal(logs[0].service_name ?? null, null);
});

test('Problem 7: a page past the end is empty', { skip }, async () => {
  assert.deepEqual((await repo.findAll({ page: 1000, limit: 10 })).logs, []);
});
