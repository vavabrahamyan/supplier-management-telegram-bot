import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.ts';
import { SupplierRepository } from '../src/features/suppliers/supplier.repository.ts';
import { ReminderRepository } from '../src/features/reminders/reminder.repository.ts';

test('reminders are supplier isolated and use revisions to reject repeated advancement', () => {
  const db = openDatabase(':memory:');
  try {
    const suppliers = new SupplierRepository(db); const a = suppliers.create({name: 'A'}); const b = suppliers.create({name: 'B'});
    const repo = new ReminderRepository(db); const now = new Date('2026-01-01T00:00:00Z');
    const item = repo.save(a.id, {mode: 'weekly', anchorDate: '2026-01-01', time: '10:00'}, 42, now);
    assert.equal(repo.get(b.id), undefined);
    assert.equal(repo.due(new Date('2026-01-08T07:00:00Z')).length, 1);
    assert.equal(repo.advance(item, new Date('2026-01-08T07:00:00Z')), true);
    assert.equal(repo.advance(item, new Date('2026-01-08T07:00:00Z')), false);
    assert.equal(repo.disable(a.id), true); assert.equal(repo.due(new Date('2027-01-01T00:00:00Z')).length, 0);
  } finally { db.close(); }
});
