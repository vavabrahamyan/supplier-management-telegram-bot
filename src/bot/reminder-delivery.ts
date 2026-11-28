import type { Telegraf } from 'telegraf';
import type { SupplierRepository } from '../features/suppliers/supplier.repository.ts';
import type { Reminder } from '../features/reminders/reminder.types.ts';

export function reminderDelivery(bot: Telegraf, suppliers: SupplierRepository): (reminder: Reminder) => Promise<void> {
  return async (reminder) => {
    const supplier = suppliers.getById(reminder.supplierId);
    if (!supplier || supplier.archived) throw new Error('Supplier unavailable');
    await bot.telegram.sendMessage(reminder.chatId, `${supplier.name}\n\nԺամանակն է կապ հաստատել մատակարարի հետ։`, {
      entities: [{ type: 'bold', offset: 0, length: supplier.name.length }],
      reply_markup: { inline_keyboard: [[{ text: '📋 Պատվերի ցուցակ', callback_data: `remorder:${supplier.id}` }]] },
    });
  };
}
