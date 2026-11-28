import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.ts';
import { SupplierRepository } from '../src/features/suppliers/supplier.repository.ts';
import { ReminderRepository } from '../src/features/reminders/reminder.repository.ts';
import { ReminderScheduler } from '../src/features/reminders/reminder.scheduler.ts';

for (const operation of ['edit', 'disable'] as const) {
  test(`${operation} during an in-flight delivery preserves the newer state`, async () => {
    const db = openDatabase(':memory:');
    try {
      const supplier = new SupplierRepository(db).create({ name: 'A' });
      const repo = new ReminderRepository(db);
      repo.save(supplier.id, { mode: 'weekly', anchorDate: '2026-01-01', time: '10:00' }, 42, new Date('2026-01-01T00:00:00Z'));
      let release!: () => void; let started!: () => void;
      const sending = new Promise<void>((resolve) => { started = resolve; });
      const gate = new Promise<void>((resolve) => { release = resolve; });
      let sent = 0;
      const scheduler = new ReminderScheduler(repo, async () => { sent++; started(); await gate; }, () => new Date('2026-01-20T00:00:00Z'));
      const running = scheduler.tick(); await sending;
      const concurrent = scheduler.tick();
      if (operation === 'edit') repo.save(supplier.id, { mode: 'monthly', anchorDate: '2026-01-20', time: '11:00' }, 42, new Date('2026-01-20T00:00:00Z'));
      else repo.disable(supplier.id);
      const updated = repo.get(supplier.id)!; release(); await Promise.all([running, concurrent]);
      assert.equal(sent, 1); assert.deepEqual(repo.get(supplier.id), updated);
      if (operation === 'disable') assert.equal(repo.get(supplier.id)!.enabled, false);
      else assert.equal(repo.get(supplier.id)!.schedule.mode, 'monthly');
    } finally { db.close(); }
  });
}
