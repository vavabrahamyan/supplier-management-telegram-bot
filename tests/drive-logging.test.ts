import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { GoogleDrive } from '../src/integrations/google-drive/drive.ts';

test('Drive request logs expose only safe operation and status', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'drive-logging-'));
  try {
    const path = join(dir, 'token.json');
    writeFileSync(path, JSON.stringify({ refresh_token: 'test-secret-token' }));
    const logs: string[] = [];
    const logger = { debug: (_: string, message: string) => logs.push(message), info: (_: string, message: string) => logs.push(message), warn: (_: string, message: string) => logs.push(message), error: (_: string, message: string) => logs.push(message) };
    const drive = new GoogleDrive('test-id', 'test-secret', path, logger);
    (drive as unknown as { api: unknown }).api = { files: { get: async () => { throw { code: 403, message: 'test-secret-token' }; } } };
    await assert.rejects(() => drive.get('private-file-id'));
    assert.equal(logs[0], 'Starting read file');
    assert.match(logs[1]!, /^Failed read file \(HTTP 403\) after \d+ ms$/);
    assert.ok(logs.every((line) => !line.includes('secret') && !line.includes('private-file-id')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
