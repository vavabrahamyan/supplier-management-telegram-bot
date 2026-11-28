import 'dotenv/config';
import { createBot } from './bot/bot.ts';
import { loadConfig } from './config/config.ts';
import { createLogger } from './utils/logger.ts';
import { openDatabase } from './db/database.ts';
import { BatchRepository } from './features/price-list-batches/batch.repository.ts';
import { BatchService } from './features/price-list-batches/batch.service.ts';
import { GoogleDrive } from './integrations/google-drive/drive.ts';
import { NoteRepository } from './features/notes/note.repository.ts';
import { WaitingRepository } from './features/waiting/waiting.repository.ts';
import { OrderRepository } from './features/orders/order.repository.ts';
import { SupplierRepository } from './features/suppliers/supplier.repository.ts';
import { ReminderRepository } from './features/reminders/reminder.repository.ts';
import { ReminderScheduler } from './features/reminders/reminder.scheduler.ts';
import { reminderDelivery } from './bot/reminder-delivery.ts';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const logger = createLogger(config.logLevel);
  const db = openDatabase(config.databasePath);
  let batches: { repository: BatchRepository; service: BatchService } | undefined;
  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    try {
      const drive = new GoogleDrive(process.env.GOOGLE_CLIENT_ID.trim(), process.env.GOOGLE_CLIENT_SECRET.trim(), process.env.GOOGLE_TOKEN_PATH || './data/google-drive-token.json', logger);
      if (config.googleDriveRootFolderId) {
        const batchRepository = new BatchRepository(db);
        batches = { repository: batchRepository, service: new BatchService(batchRepository, drive, config.googleDriveRootFolderId) };
      }
    } catch { logger.warn('Drive', 'Google Drive configuration is unavailable'); }
  }
  const suppliers = new SupplierRepository(db);
  const reminders = new ReminderRepository(db);
  const bot = createBot(config, logger, suppliers, new OrderRepository(db), new WaitingRepository(db), new NoteRepository(db), batches, reminders);
  const scheduler = new ReminderScheduler(reminders, reminderDelivery(bot, suppliers), () => new Date(), () => logger.warn('Reminders', 'Reminder delivery or scheduling failed; it will be retried'));
  // launch resolves when polling stops, so register signal handlers first.
  let stopping = false;
  const shutdown = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    scheduler.stop();
    logger.info('Bot', `Received ${signal}; stopping`);
    try {
      bot.stop(signal);
    } catch {
      // Polling has not started yet; terminate without waiting for startup requests.
      db.close();
      process.exit(0);
    }
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  logger.info('Bot', 'Starting application');
  try {
    logger.info('Bot', 'Registering Telegram commands');
    await bot.telegram.setMyCommands([{ command: 'start', description: 'Մատակարարներ' }, { command: 'new', description: 'Գլխավոր էջ' }, { command: 'addsupplier', description: 'Ավելացնել մատակարար' }, { command: 'cancel', description: 'Չեղարկել' }]);
    logger.info('Bot', 'Telegram commands registered; connecting');
    await bot.launch({}, () => { logger.info('Bot', 'Telegram bot identity retrieved'); scheduler.start(); });
  } finally {
    scheduler.stop();
    await scheduler.drain();
    process.removeListener('SIGINT', shutdown);
    process.removeListener('SIGTERM', shutdown);
    db.close();
  }
}

main().catch((error: unknown) => {
  // Config errors are authored locally; Telegram and network errors can contain the token.
  const message = error instanceof Error && /^(BOT_TOKEN|ALLOWED_TELEGRAM_USERNAMES|TIMEZONE|LOG_LEVEL|GOOGLE_DRIVE_ROOT_FOLDER_ID) (is required|must be)/.test(error.message)
    ? error.message : 'Application failed to start';
  createLogger('error').error('Startup', message);
  process.exitCode = 1;
});
