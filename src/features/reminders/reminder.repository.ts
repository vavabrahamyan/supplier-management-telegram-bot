import type { DatabaseSync } from 'node:sqlite';
import type { Reminder, ReminderSchedule } from './reminder.types.ts';
import { nextOccurrence } from './schedule.ts';

export class ReminderRepository {
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) { this.db = db; }

  get(supplierId: number): Reminder | undefined {
    const row = this.db.prepare('SELECT * FROM supplier_reminders WHERE supplier_id = ?').get(supplierId);
    return row ? { supplierId: Number(row.supplier_id), schedule: JSON.parse(String(row.schedule_json)) as ReminderSchedule, chatId: Number(row.chat_id), enabled: row.enabled === 1, nextAt: String(row.next_at), revision: Number(row.revision) } : undefined;
  }

  save(supplierId: number, schedule: ReminderSchedule, chatId: number, now: Date): Reminder {
    if (!Number.isSafeInteger(chatId) || chatId === 0) throw new RangeError('Invalid destination');
    const nextAt = nextOccurrence(schedule, now).toISOString();
    const result = this.db.prepare(`INSERT INTO supplier_reminders (supplier_id, schedule_json, chat_id, enabled, next_at)
      SELECT id, ?, ?, 1, ? FROM suppliers WHERE id = ? AND archived = 0
      ON CONFLICT(supplier_id) DO UPDATE SET schedule_json = excluded.schedule_json, chat_id = excluded.chat_id,
      enabled = 1, next_at = excluded.next_at, revision = supplier_reminders.revision + 1`).run(JSON.stringify(schedule), chatId, nextAt, supplierId);
    if (Number(result.changes) !== 1) throw new Error('Supplier unavailable');
    return this.get(supplierId)!;
  }

  disable(supplierId: number): boolean {
    return Number(this.db.prepare('UPDATE supplier_reminders SET enabled = 0, revision = revision + 1 WHERE supplier_id = ? AND enabled = 1').run(supplierId).changes) === 1;
  }

  due(now: Date): Reminder[] {
    const rows = this.db.prepare(`SELECT r.supplier_id FROM supplier_reminders r JOIN suppliers s ON s.id = r.supplier_id
      WHERE r.enabled = 1 AND s.archived = 0 AND r.next_at <= ? ORDER BY r.next_at, r.supplier_id`).all(now.toISOString());
    return rows.map((row) => this.get(Number(row.supplier_id))!);
  }

  advance(reminder: Reminder, after: Date): boolean {
    const next = nextOccurrence(reminder.schedule, after).toISOString();
    return Number(this.db.prepare('UPDATE supplier_reminders SET next_at = ?, revision = revision + 1 WHERE supplier_id = ? AND enabled = 1 AND revision = ? AND next_at = ?').run(next, reminder.supplierId, reminder.revision, reminder.nextAt).changes) === 1;
  }
}
