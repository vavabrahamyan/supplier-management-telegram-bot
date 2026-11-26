import type { BatchRepository } from './batch.repository.ts';
import type { BatchFile } from './batch.types.ts';

interface DriveEntry { id?: string | null; name?: string | null; parents?: string[] | null; mimeType?: string | null; size?: string | null; trashed?: boolean | null }
interface BatchDrive {
  generateId(): Promise<string>;
  get(id: string): Promise<DriveEntry>;
  createFolder(id: string, name: string, parent?: string): Promise<void>;
  upload(id: string, name: string, mimeType: string, parent: string, data: Buffer): Promise<void>;
  rename(id: string, name: string): Promise<void>;
}

export class DriveRootUnavailableError extends Error {
  constructor() { super('Configured Drive root is unavailable'); }
}

export class BatchService {
  private readonly repo: BatchRepository;
  private readonly drive: BatchDrive;
  private readonly root: string;
  private rootChecked = false;
  private readonly supplierFolders = new Set<string>();
  private readonly archiving = new Set<number>();
  constructor(repo: BatchRepository, drive: BatchDrive, root: string) { this.repo = repo; this.drive = drive; this.root = root; }
  async archive(supplierId: number, versionId: number): Promise<void> {
    if (this.archiving.has(versionId)) throw new Error('Archive in progress');
    this.archiving.add(versionId);
    try {
      const versions = this.repo.list(supplierId);
      const version = versions.find((v) => v.id === versionId && v.status === 'current');
      if (!version || versions.some((v) => v.status === 'uploading' && v.brand.toLowerCase() === version.brand.toLowerCase())) throw new Error('Price list changed');
      const archivedName = `[Archived] ${version.folderName}`;
      const folder = await this.drive.get(version.folderId);
      if (folder.name !== version.folderName && folder.name !== archivedName) throw new Error('Folder changed');
      if (folder.name !== archivedName) {
        try { await this.drive.rename(version.folderId, archivedName); }
        catch (error) { if ((await this.drive.get(version.folderId)).name !== archivedName) throw error; }
      }
      if ((await this.drive.get(version.folderId)).name !== archivedName) throw new Error('Archive verification failed');
      try { this.repo.archive(supplierId, versionId); }
      catch (error) {
        try { await this.drive.rename(version.folderId, version.folderName); } catch { /* Retry archive to reconcile if rollback is unavailable. */ }
        throw error;
      }
    } finally { this.archiving.delete(versionId); }
  }
  private async lookup(id: string): Promise<DriveEntry | undefined> {
    try { return await this.drive.get(id); } catch (error) { if (typeof error === 'object' && error !== null && 'code' in error && error.code === 404) return undefined; throw error; }
  }
  private async ensureFolder(id: string, name: string, parent: string): Promise<void> {
    let item = await this.lookup(id);
    if (!item) {
      try { await this.drive.createFolder(id, name, parent); } catch (error) { item = await this.lookup(id); if (!item) throw error; }
      item ??= await this.drive.get(id);
    }
    if (item.trashed || item.mimeType !== 'application/vnd.google-apps.folder' || !item.parents?.includes(parent)) throw new Error('Unexpected folder');
  }
  async reserve(supplierId: number, supplierName: string, brand: string, files: readonly BatchFile[], expectedId: number | null): Promise<number> {
    if (!this.root) throw new Error('Drive root required');
    if (!this.rootChecked) {
      let root: DriveEntry;
      try { root = await this.drive.get(this.root); }
      catch (error) {
        const code = typeof error === 'object' && error !== null && 'code' in error ? Number(error.code) : undefined;
        if (code === 403 || code === 404) throw new DriveRootUnavailableError();
        throw error;
      }
      if (root.trashed || root.mimeType !== 'application/vnd.google-apps.folder') throw new DriveRootUnavailableError();
      this.rootChecked = true;
    }
    const supplierFolder = this.repo.supplierFolder(supplierId) ?? this.repo.reserveSupplierFolder(supplierId, await this.drive.generateId());
    if (!this.supplierFolders.has(supplierFolder)) {
      await this.ensureFolder(supplierFolder, supplierName, this.root);
      this.supplierFolders.add(supplierFolder);
    }
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Yerevan', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const base = `${brand.trim()} - ${date}`;
    const taken = new Set(this.repo.list(supplierId).map((version) => version.folderName.replace(/^\[Archived\] /, '')));
    let name = base; let index = 2;
    while (taken.has(name)) name = `${base} (${index++})`;
    const folderId = await this.drive.generateId();
    const entries = [];
    for (const file of files) entries.push({ ...file, driveFileId: await this.drive.generateId() });
    return this.repo.reserve(supplierId, brand, folderId, name, entries, expectedId);
  }
  async execute(supplierId: number, versionId: number, download: (file: BatchFile) => Promise<Buffer>): Promise<void> {
    const version = this.repo.list(supplierId).find((item) => item.id === versionId && item.status === 'uploading');
    const supplierFolder = this.repo.supplierFolder(supplierId);
    if (!version || !supplierFolder) throw new Error('Batch unavailable');
    const temporaryName = `[Uploading] ${version.folderName}`;
    await this.ensureFolder(version.folderId, temporaryName, supplierFolder);
    for (const file of this.repo.files(supplierId, versionId)) {
      if (file.verified) continue;
      let remote = await this.lookup(file.driveFileId);
      if (!remote) {
        const data = await download(file);
        if (data.length !== file.size) throw new Error('File size mismatch');
        try { await this.drive.upload(file.driveFileId, file.filename, file.mimeType, version.folderId, data); } catch (error) { remote = await this.lookup(file.driveFileId); if (!remote) throw error; }
        remote ??= await this.drive.get(file.driveFileId);
      }
      if (remote.trashed || remote.name !== file.filename || Number(remote.size) !== file.size || !remote.parents?.includes(version.folderId)) throw new Error('File verification failed');
      this.repo.verify(versionId, file.driveFileId);
    }
    const versions = this.repo.list(supplierId);
    const previous = versions.find((item) => item.brand.toLowerCase().normalize('NFC') === version.brand.toLowerCase().normalize('NFC') && item.status === 'current');
    if (previous) {
      let folder = await this.drive.get(previous.folderId);
      const archived = `[Archived] ${previous.folderName}`;
      if (folder.name !== archived) {
        if (folder.name !== previous.folderName) throw new Error('Previous folder changed');
        try { await this.drive.rename(previous.folderId, archived); } catch (error) { folder = await this.drive.get(previous.folderId); if (folder.name !== archived) throw error; }
        folder = await this.drive.get(previous.folderId);
        if (folder.name !== archived) throw new Error('Archive verification failed');
      }
    }
    let folder = await this.drive.get(version.folderId);
    // Older pending uploads may already use the final name.
    if (folder.name !== version.folderName) {
      if (folder.name !== temporaryName) throw new Error('Upload folder changed');
      try { await this.drive.rename(version.folderId, version.folderName); } catch (error) {
        folder = await this.drive.get(version.folderId);
        if (folder.name !== version.folderName) throw error;
      }
    }
    this.repo.complete(supplierId, versionId);
  }
}
