import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { createRoot } = createRequire(import.meta.url)('../scripts/google-drive-create-root.cjs');

test('creates and verifies a root folder and returns its ID', async () => {
  const calls: unknown[] = [];
  const drive = { files: {
    async create(args: unknown) { calls.push(args); return { data: { id: 'folder-id' } }; },
    async get(args: unknown) { calls.push(args); return { data: { mimeType: 'application/vnd.google-apps.folder', isAppAuthorized: true, capabilities: { canAddChildren: true } } }; },
  } };
  assert.equal(await createRoot(drive), 'folder-id');
  assert.equal(calls.length, 2);
  assert.match(JSON.stringify(calls[0]), /Price Lists \[bot\]/);
});

test('rejects a folder without write access and propagates API failures', async () => {
  const drive = { files: { async create() { return { data: { id: 'folder-id' } }; }, async get() { return { data: { mimeType: 'application/vnd.google-apps.folder', isAppAuthorized: true, capabilities: { canAddChildren: false } } }; } } };
  await assert.rejects(() => createRoot(drive), /verification/);
  drive.files.create = async () => { throw new Error('unavailable'); };
  await assert.rejects(() => createRoot(drive), /unavailable/);
});
