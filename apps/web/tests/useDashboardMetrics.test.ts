import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { useDashboardMetrics } from '../src/hooks/useDashboardMetrics';
import { api } from '../src/lib/api';

function renderHook(client: QueryClient, from?: string, to?: string) {
  const Probe = () => {
    useDashboardMetrics(from, to);
    return null;
  };
  renderToString(createElement(QueryClientProvider, { client }, createElement(Probe)));
}

afterEach(() => mock.restoreAll());

test('Problem 9: changing only from or only to creates a new query', () => {
  const client = new QueryClient();
  renderHook(client, '2024-06-01', '2024-06-03');
  renderHook(client, '2024-06-02', '2024-06-03');
  renderHook(client, '2024-06-02', '2024-06-04');
  assert.equal(client.getQueryCache().getAll().length, 3);
});

test('Problem 9: the same range reuses the existing query', () => {
  const client = new QueryClient();
  renderHook(client, '2024-06-01', '2024-06-02');
  renderHook(client, '2024-06-01', '2024-06-02');
  assert.equal(client.getQueryCache().getAll().length, 1);
});

test('Problem 9: the selected range is sent to the summary endpoint', async () => {
  const get = mock.method(api, 'get', async () => ({ data: { data: {} } }));
  const client = new QueryClient();
  renderHook(client, '2024-06-01', '2024-06-02');
  await client.getQueryCache().getAll()[0].fetch();
  assert.deepEqual(get.mock.calls[0].arguments, [
    '/metrics/summary',
    { params: { from: '2024-06-01', to: '2024-06-02' } },
  ]);
});
