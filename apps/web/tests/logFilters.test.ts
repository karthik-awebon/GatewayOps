import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LogFilters } from '../src/components/logs/LogFilters';

test('Problem 10: the log filters offer empty From and To dates', () => {
  const html = renderToStaticMarkup(createElement(LogFilters, { onFilterChange: () => {}, services: [] }));
  assert.equal(html.match(/<input type="date"[^>]*value=""/g)?.length, 2);
  assert.match(html, />From<\/label>/);
  assert.match(html, />To<\/label>/);
});
