import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import LogsPage from '../src/app/logs/page';
import { Pagination } from '../src/components/ui/Pagination';

// Next.js injects the JSX runtime for pages; outside Next.js they need React in scope.
(globalThis as any).React = React;

// Returns whether [Previous, Next] are disabled.
const disabledButtons = (page: number, pages: number) => {
  const html = renderToStaticMarkup(createElement(Pagination, { page, pages, onPageChange: () => {} }));
  return (html.match(/<button[^>]*>/g) ?? []).map((button) => button.includes('disabled=""'));
};

test('Problem 2: Previous and Next are disabled only at the ends', () => {
  assert.deepEqual(disabledButtons(1, 3), [true, false]);
  assert.deepEqual(disabledButtons(2, 3), [false, false]);
  assert.deepEqual(disabledButtons(3, 3), [false, true]);
});

test('Problem 2: Next is disabled when there are no results', () => {
  assert.deepEqual(disabledButtons(1, 0), [true, true]);
});

test('Problem 2: the Logs page shows the rows returned by the API', () => {
  const client = new QueryClient();
  client.setQueryData(['services'], []);
  client.setQueryData(['logs', 1, 10, {}], {
    logs: [{ id: '1', created_at: '2024-06-01T10:00:00Z', service_name: 'User Service', method: 'GET', endpoint: '/api/row-from-api', status_code: 200, latency_ms: 5 }],
    meta: { page: 1, limit: 10, total: 1, pages: 1 },
  });
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(LogsPage)));
  assert.match(html, /\/api\/row-from-api/);
  assert.match(html, /Showing 1 of 1 records/);
});
