import { test } from 'node:test';
import assert from 'node:assert/strict';
import { padToTargetWidth } from '../src/utils/message-width.ts';

test('calculates less padding for wider messages and preserves multiline and long content', () => {
  const padding = (s: string) => padToTargetWidth(s).length - s.length;
  assert.equal(padding('Մատակարարներ'), 20);
  assert.ok(padding('Մատակարարների ցանկ') < padding('Մատակարարներ'));
  assert.equal(padding('Ա'.repeat(100)), 0);
  assert.ok(padToTargetWidth('Վերնագիր\nՏող').startsWith('Վերնագիր\nՏող\u2003'));
  assert.equal(padToTargetWidth(`${'Ա'.repeat(100)}\nՏող`), `${'Ա'.repeat(100)}\nՏող`);
});
