import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../../db/database.ts';
import type { BatchFile, BatchVersion } from './batch.types.ts';

export class BatchRepository {
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) { this.db = db; }

  supplierFolder(supplierId: number): string | undefined {
    const row = this.db.prepare('SELECT folder_id FROM price_batch_suppliers WHERE supplier_id = ?').get(supplierId);
    return row ? String(row.folder_id) : undefined;
  }
  reserveSupplierFolder(supplierId: number, id: string): string {
    this.db.prepare('INSERT OR IGNORE INTO price_batch_suppliers (supplier_id, folder_id) VALUES (?, ?)').run(supplierId, id);
    const actual = this.supplierFolder(supplierId); if (!actual) throw new Error('Cannot reserve supplier folder'); return actual;
  }
  files(supplierId: number, versionId: number): (BatchFile & { driveFileId: string; verified: boolean })[] {
    return this.db.prepare('SELECT f.* FROM price_batch_files f JOIN price_batch_versions v ON v.id = f.version_id JOIN price_brands b ON b.id = v.brand_id WHERE b.supplier_id = ? AND v.id = ? ORDER BY f.id').all(supplierId, versionId).map((row) => ({ telegramUniqueId: String(row.telegram_unique_id), telegramFileId: String(row.telegram_file_id), filename: String(row.filename), mimeType: String(row.mime_type), size: Number(row.file_size), driveFileId: String(row.drive_file_id), verified: row.verified === 1 }));
  }

  reserve(supplierId: number, brand: string, folderId: string, folderName: string, files: readonly (BatchFile & { driveFileId: string })[], expectedCurrentId: number | null): number {
    const name = brand.trim().normalize('NFC');
    if (!name || name.length > 100 || /[\u0000-\u001f\u007f-\u009f]/u.test(name) || !files.length || new Set(files.map((f) => f.telegramUniqueId)).size !== files.length) throw new TypeError('Invalid batch');
    return transaction(this.db, () => {
      if (!this.db.prepare('SELECT 1 FROM suppliers WHERE id = ? AND archived = 0').get(supplierId)) throw new Error('Supplier unavailable');
      const key = name.toLowerCase().normalize('NFC');
      this.db.prepare('INSERT INTO price_brands (supplier_id, name, name_key) VALUES (?, ?, ?) ON CONFLICT(supplier_id, name_key) DO NOTHING').run(supplierId, name, key);
      const brandId = Number(this.db.prepare('SELECT id FROM price_brands WHERE supplier_id = ? AND name_key = ?').get(supplierId, key)!.id);
      const current = this.db.prepare("SELECT id FROM price_batch_versions WHERE brand_id = ? AND status = 'current'").get(brandId);
      if ((current ? Number(current.id) : null) !== expectedCurrentId) throw new Error('Price list changed');
      const version = Number(this.db.prepare("INSERT INTO price_batch_versions (brand_id, folder_id, folder_name, status, previous_version_id) VALUES (?, ?, ?, 'uploading', ?)").run(brandId, folderId, folderName, expectedCurrentId).lastInsertRowid);
      const insert = this.db.prepare('INSERT INTO price_batch_files (version_id, telegram_unique_id, telegram_file_id, filename, mime_type, file_size, drive_file_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const file of files) insert.run(version, file.telegramUniqueId, file.telegramFileId, file.filename, file.mimeType, file.size, file.driveFileId);
      return version;
    });
  }

  verify(versionId: number, driveFileId: string): void {
    const result = this.db.prepare("UPDATE price_batch_files SET verified = 1 WHERE version_id = ? AND drive_file_id = ? AND EXISTS (SELECT 1 FROM price_batch_versions WHERE id = ? AND status = 'uploading')").run(versionId, driveFileId, versionId);
    if (Number(result.changes) !== 1) throw new Error('Invalid batch file');
  }

  archive(supplierId: number, versionId: number): void {
    const result = this.db.prepare(`UPDATE price_batch_versions SET status = 'archived', archived_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND status = 'current' AND brand_id IN (SELECT id FROM price_brands WHERE supplier_id = ?)
      AND NOT EXISTS (SELECT 1 FROM price_batch_versions pending WHERE pending.previous_version_id = ? AND pending.status = 'uploading')`).run(versionId, supplierId, versionId);
    if (Number(result.changes) !== 1) throw new Error('Price list changed');
  }

  complete(supplierId: number, versionId: number): void {
    transaction(this.db, () => {
      const row = this.db.prepare("SELECT v.* FROM price_batch_versions v JOIN price_brands b ON b.id = v.brand_id WHERE v.id = ? AND b.supplier_id = ? AND v.status = 'uploading'").get(versionId, supplierId);
      if (!row) throw new Error('Batch unavailable');
      const pending = this.db.prepare('SELECT count(*) AS n FROM price_batch_files WHERE version_id = ? AND verified = 0').get(versionId);
      if (Number(pending!.n) !== 0 || Number(this.db.prepare('SELECT count(*) AS n FROM price_batch_files WHERE version_id = ?').get(versionId)!.n) === 0) throw new Error('Batch is incomplete');
      if (row.previous_version_id !== null) {
        const updated = this.db.prepare("UPDATE price_batch_versions SET status = 'archived', archived_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND brand_id = ? AND status = 'current'").run(Number(row.previous_version_id), Number(row.brand_id));
        if (Number(updated.changes) !== 1) throw new Error('Price list changed');
      }
      this.db.prepare("UPDATE price_batch_versions SET status = 'current' WHERE id = ? AND status = 'uploading'").run(versionId);
    });
  }

  list(supplierId: number): BatchVersion[] {
    return this.db.prepare('SELECT v.*, b.supplier_id, b.name FROM price_batch_versions v JOIN price_brands b ON b.id = v.brand_id WHERE b.supplier_id = ? ORDER BY v.id DESC').all(supplierId).map((row) => ({ id: Number(row.id), supplierId: Number(row.supplier_id), brand: String(row.name), folderId: String(row.folder_id), folderName: String(row.folder_name), status: row.status as BatchVersion['status'] }));
  }
}
