import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';

const SECRET = 'test';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.JWT_SECRET = SECRET;

const { createApp } = require('../src/app');
const { MetricsRepository } = require('../src/repositories/metrics.repository');

const getDetailed = mock.method(MetricsRepository.prototype, 'getDetailedMetrics', async () => ({ secret: true }));
mock.method(MetricsRepository.prototype, 'getServiceDistribution', async () => []);

let server: Server;
let baseUrl: string;

before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}/api/v1/metrics`;
});

after(() => {
  server.close();
  mock.restoreAll();
});

const sign = (payload: object, secret = SECRET, expiresIn = 60) => jwt.sign(payload, secret, { expiresIn });
const request = (path: string, token?: string) =>
  fetch(`${baseUrl}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

const rejected: [string, string | undefined, number][] = [
  ['no token', undefined, 401],
  ['a malformed token', 'fake_token_for_demo', 401],
  ['an expired admin token', sign({ id: '1', role: 'admin' }, SECRET, -60), 401],
  ['an admin token signed with another secret', sign({ id: '1', role: 'admin' }, 'other'), 401],
  ['a viewer token', sign({ id: '1', role: 'viewer' }), 403],
  ['a token without a role', sign({ id: '1' }), 403],
];

for (const [name, token, status] of rejected) {
  test(`Problem 8: ${name} gets ${status} and no admin data`, async () => {
    getDetailed.mock.resetCalls();
    const res = await request('/admin/detailed', token);
    assert.equal(res.status, status);
    assert.equal(((await res.json()) as any).data, undefined);
    assert.equal(getDetailed.mock.callCount(), 0);
  });
}

test('Problem 8: an admin token gets the detailed metrics', async () => {
  const res = await request('/admin/detailed', sign({ id: '1', role: 'admin' }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { data: { secret: true } });
});

test('Problem 8: every path under /admin is guarded, even an unknown one', async () => {
  assert.equal((await request('/admin/not-a-route')).status, 401);
});

test('Problem 8: public metrics routes still work without a token', async () => {
  assert.equal((await request('/service-distribution')).status, 200);
});
