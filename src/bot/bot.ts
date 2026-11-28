import { Telegraf } from 'telegraf';
import type { Config } from '../config/config.types.ts';
import type { Logger } from '../utils/logger.types.ts';
import type { SupplierRepository } from '../features/suppliers/supplier.repository.ts';
import type { OrderRepository } from '../features/orders/order.repository.ts';
import type { WaitingRepository } from '../features/waiting/waiting.repository.ts';
import type { NoteRepository } from '../features/notes/note.repository.ts';
import { registerBatchMenu } from './price-batches.ts';
import type { BatchRepository } from '../features/price-list-batches/batch.repository.ts';
import type { BatchService } from '../features/price-list-batches/batch.service.ts';
import { registerSupplierMenu } from './supplier-menu.ts';
import { registerReminderMenu } from './reminders.ts';
import type { ReminderRepository } from '../features/reminders/reminder.repository.ts';

export function createBot(config: Config, logger: Logger, suppliers: SupplierRepository, orders: OrderRepository, waiting: WaitingRepository, notes: NoteRepository, batches?: { repository: BatchRepository; service: BatchService }, reminders?: ReminderRepository): Telegraf {
  const bot = new Telegraf(config.botToken);
  bot.use(async (ctx, next) => {
    if (!ctx.from?.username || !config.allowedTelegramUsernames.has(ctx.from.username.toLowerCase())) {
      logger.warn('Bot', 'Ignored an unauthorized update');
      return;
    }
    if (ctx.callbackQuery) logger.info('Bot', 'Received an authorized button update');
    else if (ctx.message && 'document' in ctx.message) logger.info('Bot', 'Received an authorized document update');
    else if (ctx.message && 'photo' in ctx.message) logger.info('Bot', 'Received an authorized photo update');
    else if (ctx.message && 'text' in ctx.message) logger.info('Bot', 'Received an authorized text update');
    else logger.debug('Bot', 'Received another authorized update');
    await next();
  });
  const batchMenu = batches ? registerBatchMenu(bot, batches.repository, batches.service, suppliers) : undefined;
  const reminderMenu = reminders ? registerReminderMenu(bot, reminders, suppliers) : undefined;
  registerSupplierMenu(bot, suppliers, orders, waiting, notes, logger, batchMenu, reminderMenu, reminders);
  bot.catch(() => {
    logger.error('Bot', 'An update could not be processed');
  });
  return bot;
}
