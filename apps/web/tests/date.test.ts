import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toUnixSeconds } from '../src/lib/date';

test('Problem 5: dates are converted to whole Unix seconds', () => {
  assert.equal(toUnixSeconds('2024-06-01T10:00:00Z'), 1717236000);
  assert.equal(toUnixSeconds('2024-06-01T10:01:30.999Z'), 1717236090);
});

test('Problem 5: a picker value without a timezone is read as local time', () => {
  assert.equal(toUnixSeconds('2024-06-01T10:00'), new Date(2024, 5, 1, 10, 0).getTime() / 1000);
});

test('Problem 5: a cleared or invalid date is left out', () => {
  assert.equal(toUnixSeconds(''), undefined);
  assert.equal(toUnixSeconds('not-a-date'), undefined);
});
