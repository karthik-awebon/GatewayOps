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
const PAGED_START = Date.parse('2024-05-01T10:00:00Z');
const ORPHAN_ID = '650e8400-e29b-41d4-a716-446655449999';

const log = (service_id: string, endpoint: string, created_at: Date, status_code = 200) => ({
  service_id, endpoint, method: 'GET', status_code, latency_ms: 100, created_at,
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
    ...Array.from({ length: 25 }, (_, i) => log(ids[0], '/api/paged', new Date(PAGED_START + i * 1000))),
    ...Array.from({ length: 200 }, () => log(ids[0], '/api/ties', new Date(PAGED_START))),
    ...[200, 299, 400, 499, 500, 599].map((code) => log(ids[1], '/api/filter', new Date('2024-04-01T10:00:00Z'), code)),
    ...['02-28T23:59:59.999', '02-29T00:00:00.000', '02-29T12:00:00.000', '02-29T23:59:59.999', '03-01T00:00:00.000', '03-01T12:00:00.000']
      .map((time) => log(ids[0], '/api/day', new Date(`2024-${time}Z`))),
    ...[404, 500, 503].map((code) => log(ids[0], '/api/filter', new Date('2024-04-02T10:00:00Z'), code)),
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

// Positions of the 25 '/api/paged' logs on a page, where 1 is the newest.
const positions = async (page: number, limit: number) => {
  const { logs } = await repo.findAll({ page, limit, search: 'paged' });
  return logs.map((row: any) => 25 - (new Date(row.created_at).getTime() - PAGED_START) / 1000);
};
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

test('Problem 2: page 1 starts at the newest log and page 2 continues from it', { skip }, async () => {
  assert.deepEqual(await positions(1, 10), range(1, 10));
  assert.deepEqual(await positions(2, 10), range(11, 20));
});

test('Problem 2: the last page is reachable when partly or completely filled', { skip }, async () => {
  assert.deepEqual(await positions(3, 10), range(21, 25));
  assert.deepEqual(await positions(5, 5), range(21, 25));
  assert.deepEqual(await positions(4, 10), []);
});

test('Problem 2: a single page holds every log', { skip }, async () => {
  assert.deepEqual(await positions(1, 25), range(1, 25));
});

test('Problem 2: logs sharing a timestamp are neither repeated nor missed', { skip }, async () => {
  const seen = new Set<string>();
  for (let page = 1; page <= 20; page++) {
    const { logs } = await repo.findAll({ page, limit: 10, search: 'ties' });
    for (const row of logs) seen.add(row.id);
  }
  assert.equal(seen.size, 200);
});

// Returns "service status" for every log matching the filters.
const matches = async (filters: object) => {
  const { logs, meta } = await repo.findAll({ page: 1, limit: 1000, ...filters });
  assert.equal(Number(meta.total), logs.length);
  return logs.map((row: any) => `${row.service_name} ${row.status_code}`).sort();
};

test('Problem 4: service and status group are combined with AND', { skip }, async () => {
  assert.deepEqual(await matches({ service: 'payment-service', statusCode: 5 }), ['Payment Service 500', 'Payment Service 599']);
});

test('Problem 4: service and exact status are combined with AND', { skip }, async () => {
  assert.deepEqual(await matches({ service: 'payment-service', statusCode: 500 }), ['Payment Service 500']);
  assert.deepEqual(await matches({ service: 'payment-service', statusCode: 404 }), []);
});

test('Problem 4: a status group covers x00 to x99 across services', { skip }, async () => {
  assert.deepEqual(await matches({ statusCode: 4 }), ['Payment Service 400', 'Payment Service 499', 'User Service 404']);
  assert.deepEqual(await matches({ statusCode: 2, search: 'filter' }), ['Payment Service 200', 'Payment Service 299']);
});

test('Problem 4: service, status, search and dates all apply together', { skip }, async () => {
  const filters = { service: 'payment-service', statusCode: 5, search: 'filter', from: '2024-04-01', to: '2024-04-02' };
  assert.deepEqual(await matches(filters), ['Payment Service 500', 'Payment Service 599']);
  assert.deepEqual(await matches({ ...filters, search: 'users' }), []);
  assert.deepEqual(await matches({ ...filters, from: '2024-04-02', to: '2024-04-03' }), []);
});

test('Problem 4: an unknown service returns no logs', { skip }, async () => {
  assert.deepEqual(await matches({ service: 'no-such-service' }), []);
  assert.deepEqual(await matches({ service: 'no-such-service', statusCode: 5 }), []);
});

// Returns the times of the '/api/day' logs in the range, oldest first, as MM-DDTHH:mm:ss.sss.
const timesBetween = async (from: string, to: string) => {
  const { logs, meta } = await repo.findAll({ page: 1, limit: 100, search: '/api/day', from, to });
  assert.equal(Number(meta.total), logs.length);
  return logs.map((row: any) => new Date(row.created_at).toISOString().slice(5, 23)).reverse();
};

test('Problem 10: a single day covers its first to last moment and nothing else', { skip }, async () => {
  assert.deepEqual(await timesBetween('2024-02-29', '2024-02-29'), [
    '02-29T00:00:00.000', '02-29T12:00:00.000', '02-29T23:59:59.999',
  ]);
});

test('Problem 10: a multi-day range includes all of its last day, across a month end', { skip }, async () => {
  assert.deepEqual(await timesBetween('2024-02-28', '2024-02-29'), [
    '02-28T23:59:59.999', '02-29T00:00:00.000', '02-29T12:00:00.000', '02-29T23:59:59.999',
  ]);
  assert.equal((await timesBetween('2024-02-28', '2024-03-01')).length, 6);
});

test('Problem 10: an end value with a time is still exact and inclusive', { skip }, async () => {
  assert.deepEqual(await timesBetween('2024-02-29T00:00:00Z', '2024-02-29T12:00:00Z'), [
    '02-29T00:00:00.000', '02-29T12:00:00.000',
  ]);
  assert.deepEqual(await timesBetween('2024-02-29', '2024-02-29T11:59:59Z'), ['02-29T00:00:00.000']);
});

test('Problem 10: days without logs and reversed ranges are empty', { skip }, async () => {
  assert.deepEqual(await timesBetween('2024-01-15', '2024-01-15'), []);
  assert.deepEqual(await timesBetween('2024-03-01', '2024-02-28'), []);
});
