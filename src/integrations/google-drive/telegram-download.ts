/** Telegram's hosted Bot API currently allows downloads up to 20 MB. */
export const MAX_TELEGRAM_DOWNLOAD = 20_000_000;
export async function downloadTelegramFile(url: URL, expectedSize: number): Promise<Buffer> {
  if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0 || expectedSize > MAX_TELEGRAM_DOWNLOAD) throw new RangeError('Unsupported file size');
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
  if (!response.ok || !response.body) throw new Error('File download failed');
  const chunks: Buffer[] = []; let length = 0;
  for await (const value of response.body) {
    length += value.length;
    if (length > MAX_TELEGRAM_DOWNLOAD || length > expectedSize) { await response.body.cancel().catch(() => undefined); throw new RangeError('File too large'); }
    chunks.push(Buffer.from(value));
  }
  if (length !== expectedSize) throw new Error('File size mismatch');
  return Buffer.concat(chunks, length);
}
