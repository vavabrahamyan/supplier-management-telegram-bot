import { google, type drive_v3 } from 'googleapis';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import type { Logger } from '../../utils/logger.types.ts';

export class GoogleDrive {
  private readonly api: drive_v3.Drive;
  private readonly logger: Logger | undefined;

  constructor(clientId: string, clientSecret: string, tokenPath: string, logger?: Logger) {
    this.logger = logger;
    const credentials = JSON.parse(readFileSync(tokenPath, 'utf8')) as { refresh_token?: unknown };
    if (typeof credentials.refresh_token !== 'string' || !credentials.refresh_token) throw new Error('Drive refresh token is missing');
    const auth = new google.auth.OAuth2(clientId, clientSecret);
    auth.setCredentials({ refresh_token: credentials.refresh_token });
    this.api = google.drive({ version: 'v3', auth });
  }

  private async request<T>(step: 'generate ID' | 'read file' | 'create folder' | 'upload file' | 'move file' | 'rename folder', operation: () => Promise<T>): Promise<T> {
    this.logger?.info('Drive', `Starting ${step}`);
    const started = performance.now();
    try {
      const result = await operation();
      this.logger?.info('Drive', `Finished ${step} in ${Math.round(performance.now() - started)} ms`);
      return result;
    } catch (error) {
      // Only expose known HTTP status codes; API errors may contain secrets.
      const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
      const allowed = [400, 401, 403, 404, 408, 409, 429, 500, 502, 503, 504];
      this.logger?.warn('Drive', allowed.includes(Number(code)) ? `Failed ${step} (HTTP ${Number(code)}) after ${Math.round(performance.now() - started)} ms` : `Failed ${step} after ${Math.round(performance.now() - started)} ms`);
      throw error;
    }
  }

  async generateId(): Promise<string> {
    const result = await this.request('generate ID', () => this.api.files.generateIds({ count: 1, space: 'drive' }, { timeout: 30_000, retry: false }));
    const id = result.data.ids?.[0];
    if (!id) throw new Error('Drive did not return a file ID');
    return id;
  }

  async get(id: string): Promise<drive_v3.Schema$File> {
    for (let attempt = 0; ; attempt++) {
      try {
        return (await this.request('read file', () => this.api.files.get({ fileId: id, fields: 'id,name,mimeType,parents,webViewLink,trashed,size' }, { timeout: 30_000, retry: false }))).data;
      } catch (error) {
        const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
        if (attempt >= 2 || ![408, 429, 500, 502, 503, 504].includes(Number(code))) throw error;
        await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
      }
    }
  }

  async createFolder(id: string, name: string, parent?: string): Promise<void> {
    await this.request('create folder', () => this.api.files.create({ requestBody: { id, name, mimeType: 'application/vnd.google-apps.folder', ...(parent ? { parents: [parent] } : {}) }, fields: 'id' }, { timeout: 30_000, retry: false }));
  }

  async upload(id: string, name: string, mimeType: string, parent: string, data: Buffer): Promise<void> {
    await this.request('upload file', () => this.api.files.create({ requestBody: { id, name, parents: [parent] }, media: { mimeType, body: Readable.from(data) }, fields: 'id' }, { timeout: 60_000, retry: false }));
  }

  async rename(id: string, name: string): Promise<void> {
    await this.request('rename folder', () => this.api.files.update({ fileId: id, requestBody: { name }, fields: 'id,name' }, { timeout: 30_000, retry: false }));
  }

  async move(id: string, from: string, to: string): Promise<void> {
    await this.request('move file', () => this.api.files.update({ fileId: id, addParents: to, removeParents: from, fields: 'id,parents' }, { timeout: 30_000, retry: false }));
  }
}
