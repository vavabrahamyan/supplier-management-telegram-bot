const { readFileSync } = require('node:fs');
const { google } = require('googleapis');

async function createRoot(drive) {
  const options = { timeout: 30000, retry: false };
  const created = await drive.files.create({ requestBody: { name: 'Price Lists [bot]', mimeType: 'application/vnd.google-apps.folder' }, fields: 'id' }, options);
  if (!created.data.id) throw new Error('missing folder ID');
  const result = await drive.files.get({ fileId: created.data.id, fields: 'id,mimeType,isAppAuthorized,capabilities(canAddChildren)' }, options);
  if (result.data.mimeType !== 'application/vnd.google-apps.folder' || result.data.isAppAuthorized !== true || result.data.capabilities?.canAddChildren !== true) throw new Error('folder verification failed');
  return created.data.id;
}

async function main() {
  require('dotenv').config({ quiet: true });
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) throw new Error('missing OAuth configuration');
  const token = JSON.parse(readFileSync(process.env.GOOGLE_TOKEN_PATH || './data/google-drive-token.json', 'utf8'));
  if (typeof token.refresh_token !== 'string' || !token.refresh_token) throw new Error('missing refresh token');
  const auth = new google.auth.OAuth2(clientId, clientSecret);
  auth.setCredentials({ refresh_token: token.refresh_token });
  const id = await createRoot(google.drive({ version: 'v3', auth }));
  console.log(`GOOGLE_DRIVE_ROOT_FOLDER_ID=${id}`);
  console.log('Copy this value into .env. Each run creates a separate folder.');
}

if (require.main === module) main().catch((error) => {
  const status = Number(error?.response?.status || error?.code);
  const reason = error?.response?.data?.error?.errors?.[0]?.reason;
  console.error(`Could not create or verify root folder${Number.isInteger(status) && status >= 400 && status <= 599 ? ` (HTTP ${status})` : ''}${typeof reason === 'string' && /^[a-zA-Z]+$/.test(reason) ? `: ${reason}` : '.'} A folder may have been created; check Drive before retrying.`);
  process.exitCode = 1;
});

module.exports = { createRoot };
