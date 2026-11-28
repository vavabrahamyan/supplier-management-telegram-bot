import type { ReminderSchedule } from './reminder.types.ts';

const DAY = 86400000;
const timeZone = 'Asia/Yerevan';
const formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

function localInstant(year: number, month: number, day: number, hour: number, minute: number): number {
  const desired = Date.UTC(year, month, day, hour, minute);
  let result = desired;
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(result)).map((part) => [part.type, part.value]));
    const observed = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    const delta = desired - observed;
    if (!delta) return result;
    result += delta;
  }
  throw new RangeError('Local time unavailable');
}

/** First scheduled occurrence strictly after `after`, anchored to the original local date. */
export function nextOccurrence(schedule: ReminderSchedule, after: Date): Date {
  if (!Number.isFinite(after.getTime()) || !/^\d{4}-\d{2}-\d{2}$/.test(schedule.anchorDate) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(schedule.time)) throw new RangeError('Invalid schedule');
  const [year, month, day] = schedule.anchorDate.split('-').map(Number) as [number, number, number];
  const [hour, minute] = schedule.time.split(':').map(Number) as [number, number];
  const anchor = Date.UTC(year, month - 1, day);
  const check = new Date(anchor);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) throw new RangeError('Invalid schedule');
  if (schedule.mode === 'weekdays' && (!schedule.weekdays.length || schedule.weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6))) throw new RangeError('Invalid weekdays');
  if (schedule.mode === 'interval' && (!Number.isInteger(schedule.intervalDays) || schedule.intervalDays < 1 || schedule.intervalDays > 36500)) throw new RangeError('Invalid interval');
  const local = Object.fromEntries(formatter.formatToParts(after).map((part) => [part.type, part.value]));
  const localDay = Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day));
  if (schedule.mode === 'monthly') {
    let n = Math.max(0, (Number(local.year) - year) * 12 + Number(local.month) - month);
    for (; n < 120000; n++) {
      const first = new Date(Date.UTC(year, month - 1 + n, 1));
      const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
      const instant = localInstant(first.getUTCFullYear(), first.getUTCMonth(), Math.min(day, last), hour, minute);
      if (instant > after.getTime()) return new Date(instant);
    }
  } else {
    const elapsed = Math.max(0, Math.floor((localDay - anchor) / DAY));
    const interval = schedule.mode === 'weekly' ? 7 : schedule.mode === 'biweekly' ? 14 : schedule.mode === 'interval' ? schedule.intervalDays : 1;
    let n = schedule.mode === 'weekdays' ? elapsed : Math.floor(elapsed / interval) * interval;
    for (let i = 0; i < 10; i++, n += interval) {
      const date = new Date(anchor + n * DAY);
      if (schedule.mode === 'weekdays' && !schedule.weekdays.includes(date.getUTCDay())) continue;
      const instant = localInstant(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour, minute);
      if (instant > after.getTime()) return new Date(instant);
    }
  }
  throw new RangeError('Cannot calculate next occurrence');
}
