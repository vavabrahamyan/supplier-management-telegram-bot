import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextOccurrence } from '../src/features/reminders/schedule.ts';

test('fixed schedules stay anchored and use Yerevan local time', () => {
  const after = new Date('2026-01-20T06:00:00Z');
  assert.equal(nextOccurrence({ mode: 'weekly', anchorDate: '2026-01-01', time: '10:00' }, after).toISOString(), '2026-01-22T06:00:00.000Z');
  assert.equal(nextOccurrence({ mode: 'biweekly', anchorDate: '2026-01-01', time: '10:00' }, after).toISOString(), '2026-01-29T06:00:00.000Z');
  assert.equal(nextOccurrence({ mode: 'interval', anchorDate: '2026-01-01', time: '10:00', intervalDays: 10 }, after).toISOString(), '2026-01-21T06:00:00.000Z');
});

test('monthly dates clamp without drifting and weekdays honor the local calendar', () => {
  assert.equal(nextOccurrence({ mode: 'monthly', anchorDate: '2026-01-31', time: '09:30' }, new Date('2026-02-01T00:00:00Z')).toISOString(), '2026-02-28T05:30:00.000Z');
  assert.equal(nextOccurrence({ mode: 'monthly', anchorDate: '2026-01-31', time: '09:30' }, new Date('2026-03-01T00:00:00Z')).toISOString(), '2026-03-31T05:30:00.000Z');
  assert.equal(nextOccurrence({ mode: 'weekdays', anchorDate: '2026-01-01', time: '09:00', weekdays: [1, 5] }, new Date('2026-01-02T05:00:00Z')).toISOString(), '2026-01-05T05:00:00.000Z');
  assert.throws(() => nextOccurrence({ mode: 'interval', anchorDate: '2026-01-01', time: '09:00', intervalDays: 0 }, new Date()));
});

test('future start date anchors all recurrence modes', () => {
  const after = new Date('2026-11-01T00:00:00Z');
  const base = { anchorDate: '2026-12-05', time: '10:00' };
  for (const mode of ['weekly', 'biweekly', 'monthly'] as const) assert.equal(nextOccurrence({ ...base, mode }, after).toISOString(), '2026-12-05T06:00:00.000Z');
  assert.equal(nextOccurrence({ ...base, mode: 'interval', intervalDays: 10 }, after).toISOString(), '2026-12-05T06:00:00.000Z');
  assert.equal(nextOccurrence({ ...base, mode: 'weekdays', weekdays: [1] }, after).toISOString(), '2026-12-07T06:00:00.000Z');
});
