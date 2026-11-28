import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.ts';
import { SupplierRepository } from '../src/features/suppliers/supplier.repository.ts';
import { OrderRepository } from '../src/features/orders/order.repository.ts';
import { WaitingRepository } from '../src/features/waiting/waiting.repository.ts';
import { NoteRepository } from '../src/features/notes/note.repository.ts';
import { ReminderRepository } from '../src/features/reminders/reminder.repository.ts';
import { ReminderScheduler } from '../src/features/reminders/reminder.scheduler.ts';
import { reminderDelivery } from '../src/bot/reminder-delivery.ts';
import { createBot } from '../src/bot/bot.ts';
import { loadConfig } from '../src/config/config.ts';
import { createLogger } from '../src/utils/logger.ts';

test('authorized reminder setup, missed delivery, restart and order navigation', async () => {
  const db = openDatabase(':memory:'); const suppliers = new SupplierRepository(db); const supplier = suppliers.create({ name: 'Ալեքս' }); const other = suppliers.create({ name: 'Բետա' });
  const reminders = new ReminderRepository(db);
  const bot = createBot(loadConfig({ BOT_TOKEN: 'fake', ALLOWED_TELEGRAM_USERNAMES: 'Alice' }), createLogger('error'), suppliers, new OrderRepository(db), new WaitingRepository(db), new NoteRepository(db), undefined, reminders);
  bot.catch((e) => { throw e; });
  bot.botInfo = { id: 1, is_bot: true, first_name: 'Test', username: 'test_bot', can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false };
  const proto = Object.getPrototypeOf(bot.telegram) as typeof bot.telegram; const original = proto.callApi;
  const calls: { method: string; payload: any }[] = []; let messageId = 100, current = 0, update = 0; let fail = false;
  proto.callApi = (async (method: string, payload: any) => { if (fail && method === 'sendMessage') throw new Error('offline'); calls.push({ method, payload }); if (method === 'sendMessage') { const id = ++messageId; if (payload.reply_markup) current = id; return { message_id: id }; } if (method === 'editMessageText') current = payload.message_id; return true; }) as typeof bot.telegram.callApi;
  const chat = { id: 42, type: 'private' as const }; const from = { id: 42, first_name: 'A', is_bot: false, username: 'Alice' };
  const send = (text: string) => bot.handleUpdate({ update_id: ++update, message: { message_id: update, date: 0, chat, from, text, ...(text.startsWith('/') ? { entities: [{ type: 'bot_command' as const, offset: 0, length: text.length }] } : {}) } });
  const latest = () => calls.filter((c) => (c.method === 'sendMessage' || c.method === 'editMessageText') && c.payload.reply_markup).at(-1)!.payload;
  const button = (label: string) => latest().reply_markup.inline_keyboard.flat().find((b: any) => b.text === label)?.callback_data;
  const click = (data: string) => bot.handleUpdate({ update_id: ++update, callback_query: { id: String(update), from, chat_instance: 'x', message: { message_id: current, date: 0, chat }, data } });
  try {
    await send('/start'); await click(button('Ալեքս')); await click(button('🔔 Հիշեցումներ')); await click(button('➕ Միացնել')); await click(button('Ամեն շաբաթ'));
    await send('31.02.2099'); assert.match(calls.at(-1)!.payload.text, /վավեր ամսաթիվ/);
    await send('05.12.2099'); await send('09:00');
    const saved = reminders.get(supplier.id)!; assert.equal(saved.schedule.mode, 'weekly'); assert.equal(saved.schedule.anchorDate, '2099-12-05'); assert.equal(saved.chatId, 42);
    const later = new Date(new Date(saved.nextAt).getTime() + 30 * 86400000);
    const scheduler = new ReminderScheduler(reminders, reminderDelivery(bot, suppliers), () => later);
    fail = true; await scheduler.tick(); assert.equal(reminders.get(supplier.id)!.nextAt, saved.nextAt);
    fail = false; await Promise.all([scheduler.tick(), scheduler.tick()]);
    const notification = calls.filter((c) => c.method === 'sendMessage' && c.payload.text.includes('Ժամանակն է')).at(-1)!;
    assert.ok(notification); const nextAt = reminders.get(supplier.id)!.nextAt; assert.ok(nextAt > later.toISOString());
    await new ReminderScheduler(reminders, reminderDelivery(bot, suppliers), () => later).tick(); assert.equal(reminders.get(supplier.id)!.nextAt, nextAt);
    current = messageId; await click(notification.payload.reply_markup.inline_keyboard[0][0].callback_data);
    assert.match(calls.at(-1)!.payload.text, /Պատվեր/);
    await send('/start'); await click(button('Ալեքս')); await click(button('🔔 Հիշեցումներ'));
    await click(button('✏️ Փոխել')); const stale = button('Ամեն ամիս'); await click(button('Շաբաթվա օրեր'));
    await click(stale); assert.match(calls.at(-1)!.payload.text, /ակտիվ չէ/);
    await click(button('☐ Երկուշաբթի')); await click(button('✅ Շարունակել')); await click(button('Պահպանել մեկնարկի ամսաթիվը')); await send('10:30');
    assert.equal(reminders.get(supplier.id)!.schedule.mode, 'weekdays'); assert.equal(reminders.get(supplier.id)!.schedule.anchorDate, '2099-12-05');
    await click(button('🔕 Անջատել')); assert.equal(reminders.get(supplier.id)!.enabled, false);
    for (const [label, mode] of [['Ամեն երկու շաբաթ', 'biweekly'], ['Ամեն ամիս', 'monthly'], ['Ամեն N օրը', 'interval']] as const) {
      await click(button('➕ Միացնել')); await click(button(label));
      if (mode === 'interval') await send('10');
      await click(button('Պահպանել մեկնարկի ամսաթիվը')); await send('10:30'); assert.equal(reminders.get(supplier.id)!.schedule.mode, mode);
      await click(button('🔕 Անջատել'));
    }
    await click(button('➕ Միացնել')); await click(button('Ամեն շաբաթ')); await send('06.12.2099'); await send('10:30');
    assert.equal(reminders.get(supplier.id)!.schedule.anchorDate, '2099-12-06'); await click(button('🔕 Անջատել'));
    const before = calls.length;
    await bot.handleUpdate({ update_id: ++update, callback_query: { id: 'unauthorized', from: { ...from, username: 'Mallory' }, chat_instance: 'x', message: { message_id: current, date: 0, chat }, data: `remorder:${supplier.id}` } });
    assert.equal(calls.length, before);
    reminders.save(other.id, { mode: 'weekly', anchorDate: '2026-01-01', time: '09:00' }, chat.id, new Date('2026-01-01T00:00:00Z'));
    await click(`remorder:${other.id}`); assert.match(calls.at(-1)!.payload.text, /Բետա/);
    await click(`remorder:${supplier.id}`); assert.match(calls.at(-1)!.payload.text, /ակտիվ չէ/);
  } finally { proto.callApi = original; db.close(); }
});
