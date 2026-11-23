import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.ts';
import { SupplierRepository } from '../src/features/suppliers/supplier.repository.ts';
import { BatchRepository } from '../src/features/price-list-batches/batch.repository.ts';
import { BatchService, DriveRootUnavailableError } from '../src/features/price-list-batches/batch.service.ts';

test('unavailable configured root fails before reserving or creating folders', async () => {
  const db = openDatabase(':memory:');
  try {
    const supplier = new SupplierRepository(db).create({ name: 'A' });
    const repo = new BatchRepository(db); let created = false;
    const drive = {
      async get() { throw Object.assign(new Error('unavailable'), { code: 404 }); },
      async generateId() { created = true; return 'id'; },
      async createFolder() { created = true; }, async upload() {}, async rename() {},
    };
    const service = new BatchService(repo, drive, 'missing');
    await assert.rejects(() => service.reserve(supplier.id, supplier.name, 'Brand', [{ telegramUniqueId: 'u', telegramFileId: 'f', filename: 'a', mimeType: 'image/jpeg', size: 1 }], null), DriveRootUnavailableError);
    assert.equal(created, false); assert.deepEqual(repo.list(supplier.id), []);
  } finally { db.close(); }
});

test('batch metadata isolates suppliers and retains the old current version until every file is verified', () => {
  const db = openDatabase(':memory:');
  try {
    const suppliers = new SupplierRepository(db); const a = suppliers.create({name: 'A'}); const b = suppliers.create({name: 'B'}); const batches = new BatchRepository(db);
    const file = (name: string) => ({ telegramUniqueId: name, telegramFileId: name, filename: name, mimeType: 'application/pdf', size: 3, driveFileId: `drive-${name}` });
    const first = batches.reserve(a.id, 'Dager', 'folder1', 'Dager - 2026-11-22', [file('a')], null);
    batches.verify(first, 'drive-a'); batches.complete(a.id, first);
    const other = batches.reserve(b.id, 'Dager', 'folder2', 'Dager - 2026-11-22', [file('b')], null);
    batches.verify(other, 'drive-b'); batches.complete(b.id, other);
    const replacement = batches.reserve(a.id, 'DAGER', 'folder3', 'Dager - 2026-11-22 (2)', [file('c'), file('d')], first);
    batches.verify(replacement, 'drive-c'); assert.throws(() => batches.complete(a.id, replacement), /incomplete/);
    assert.equal(batches.list(a.id).find((item) => item.id === first)?.status, 'current');
    assert.throws(() => batches.complete(b.id, replacement));
    batches.verify(replacement, 'drive-d'); batches.complete(a.id, replacement);
    assert.equal(batches.list(a.id).find((item) => item.id === first)?.status, 'archived');
    assert.equal(batches.list(a.id).find((item) => item.id === replacement)?.status, 'current');
    assert.equal(batches.list(b.id)[0]?.status, 'current');
  } finally { db.close(); }
});

test('batch service verifies all files before renaming previous version', async () => {
  const { BatchService } = await import('../src/features/price-list-batches/batch.service.ts');
  const db = openDatabase(':memory:');
  try {
    const supplier = new SupplierRepository(db).create({ name: 'Alex' }); const repo = new BatchRepository(db);
    const entries = new Map<string, any>([['root', { id: 'root', mimeType: 'application/vnd.google-apps.folder' }]]); let serial = 0; let failUpload = false; let failFinalize = false; let rootReads = 0;
    const drive = {
      async generateId() { return `id${++serial}`; },
      async get(id: string) { if (id === 'root') rootReads++; if (!entries.has(id)) throw Object.assign(new Error('missing'), { code: 404 }); return entries.get(id); },
      async createFolder(id: string, name: string, parent?: string) { entries.set(id, { id, name, parents: [parent], mimeType: 'application/vnd.google-apps.folder' }); },
      async upload(id: string, name: string, _type: string, parent: string, data: Buffer) { if (failUpload) throw new Error('offline'); entries.set(id, { id, name, parents: [parent], size: String(data.length) }); },
      async rename(id: string, name: string) { if (failFinalize && !name.startsWith('[Archived]')) throw new Error('offline'); entries.get(id).name = name; },
    };
    const service = new BatchService(repo, drive, 'root');
    const item = (name: string) => ({ telegramUniqueId: name, telegramFileId: name, filename: name, mimeType: 'image/jpeg', size: 3 });
    const first = await service.reserve(supplier.id, supplier.name, 'Dager', [item('a')], null);
    await service.execute(supplier.id, first, async () => Buffer.from('abc'));
    const old = repo.list(supplier.id).find((v) => v.id === first)!;
    assert.equal(entries.get(old.folderId).name, old.folderName);
    const next = await service.reserve(supplier.id, supplier.name, 'Dager', [item('b'), item('c')], first);
    assert.equal(rootReads, 1);
    failUpload = true; await assert.rejects(() => service.execute(supplier.id, next, async () => Buffer.from('abc')));
    assert.equal(entries.get(old.folderId).name, old.folderName);
    assert.match(entries.get(repo.list(supplier.id).find((v) => v.id === next)!.folderId).name, /^\[Uploading\]/);
    assert.equal(repo.list(supplier.id).find((v) => v.id === first)?.status, 'current');
    failUpload = false; failFinalize = true;
    await assert.rejects(() => service.execute(supplier.id, next, async () => Buffer.from('abc')));
    assert.equal(repo.list(supplier.id).find((v) => v.id === first)?.status, 'current');
    failFinalize = false; await service.execute(supplier.id, next, async () => Buffer.from('abc'));
    assert.equal(entries.get(old.folderId).name, `[Archived] ${old.folderName}`);
    assert.equal(repo.list(supplier.id).find((v) => v.id === next)?.status, 'current');
  } finally { db.close(); }
});
