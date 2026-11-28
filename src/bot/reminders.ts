import { randomBytes } from 'node:crypto';
import { Markup, type Context, type Telegraf } from 'telegraf';
import type { ReminderRepository } from '../features/reminders/reminder.repository.ts';
import type { ReminderSchedule } from '../features/reminders/reminder.types.ts';
import type { SupplierRepository } from '../features/suppliers/supplier.repository.ts';
import { padToTargetWidth } from '../utils/message-width.ts';

type Mode = 'weekly' | 'biweekly' | 'monthly' | 'interval' | 'weekdays';
interface State { supplierId: number; token: string; messageId: number; stage: 'view' | 'mode' | 'days' | 'interval' | 'date' | 'time'; mode?: Mode; days: number[]; interval?: number; anchorDate?: string; preserveAnchor?: boolean; onBack: (ctx: Context) => Promise<void> }
export interface ReminderMenu { open(ctx: Context, supplierId: number, onBack: (ctx: Context) => Promise<void>): Promise<void> }
const names = ['Կիրակի', 'Երկուշաբթի', 'Երեքշաբթի', 'Չորեքշաբթի', 'Հինգշաբթի', 'Ուրբաթ', 'Շաբաթ'];
const modeLabels: Record<Mode, string> = { weekly: 'Ամեն շաբաթ', biweekly: 'Ամեն երկու շաբաթ', monthly: 'Ամեն ամիս', interval: 'Ամեն N օրը', weekdays: 'Շաբաթվա օրեր' };

export function registerReminderMenu(bot: Telegraf, repo: ReminderRepository, suppliers: SupplierRepository): ReminderMenu {
  const sessions = new Map<string, State>();
  const key = (ctx: Context) => `${ctx.chat!.id}:${ctx.from!.id}`;
  async function render(ctx: Context, state: State, edit = false): Promise<void> {
    const supplier = suppliers.getById(state.supplierId);
    if (!supplier || supplier.archived) { sessions.delete(key(ctx)); await state.onBack(ctx); return; }
    const saved = repo.get(state.supplierId); state.token = randomBytes(6).toString('hex');
    const cb = (action: string) => `rem:${state.token}:${action}`;
    const rows: ReturnType<typeof Markup.button.callback>[][] = [];
    let body = '';
    if (state.stage === 'view') {
      body = saved?.enabled ? `${modeLabels[saved.schedule.mode]} · ${saved.schedule.time}\n${saved.schedule.mode === 'interval' ? `Ամեն ${saved.schedule.intervalDays} օրը\n` : ''}${saved.schedule.mode === 'weekdays' ? `${saved.schedule.weekdays.map((d) => names[d]).join(', ')}\n` : ''}Սկիզբ՝ ${saved.schedule.anchorDate.split('-').reverse().join('.')}\nՀաջորդը՝ ${new Intl.DateTimeFormat('hy-AM', { timeZone: 'Asia/Yerevan', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(saved.nextAt))}` : 'Հիշեցումն անջատված է։';
      rows.push([Markup.button.callback(saved?.enabled ? '✏️ Փոխել' : '➕ Միացնել', cb('configure'))]);
      if (saved?.enabled) rows.push([Markup.button.callback('🔕 Անջատել', cb('disable'))]);
      rows.push([Markup.button.callback('⬅️ Հետ', cb('back'))]);
    } else if (state.stage === 'mode') {
      body = 'Ընտրեք կրկնությունը։';
      for (const [mode, label] of Object.entries(modeLabels)) rows.push([Markup.button.callback(label, cb(`mode:${mode}`))]);
      rows.push([Markup.button.callback('❌ Չեղարկել', cb('cancel'))]);
    } else if (state.stage === 'days') {
      body = 'Ընտրեք շաբաթվա օրերը։';
      names.forEach((name, day) => rows.push([Markup.button.callback(`${state.days.includes(day) ? '✅' : '☐'} ${name}`, cb(`day:${day}`))]));
      rows.push([Markup.button.callback('✅ Շարունակել', cb('daysDone'))], [Markup.button.callback('❌ Չեղարկել', cb('cancel'))]);
    } else {
      body = state.stage === 'interval' ? 'Մուտքագրեք օրերի քանակը։' : state.stage === 'date' ? 'Մուտքագրեք մեկնարկի ամսաթիվը՝ ՕՕ.ԱԱ.ՏՏՏՏ, օրինակ՝ 05.12.2026։' : 'Մուտքագրեք ժամը՝ ԺԺ:ՐՐ։';
      if (state.stage === 'date' && saved) rows.push([Markup.button.callback('Պահպանել մեկնարկի ամսաթիվը', cb('keepDate'))]);
      if (state.stage === 'date' || state.stage === 'time') rows.push([Markup.button.callback('⬅️ Հետ', cb('previous'))]);
      rows.push([Markup.button.callback('❌ Չեղարկել', cb('cancel'))]);
    }
    const text = `${supplier.name}\n\nՀիշեցումներ\n\n${body}`;
    const options = { ...Markup.inlineKeyboard(rows), entities: [{ type: 'bold' as const, offset: 0, length: supplier.name.length }, { type: 'bold' as const, offset: supplier.name.length + 2, length: 'Հիշեցումներ'.length }] };
    const output = padToTargetWidth(text);
    if (edit && ctx.callbackQuery?.message) { await ctx.editMessageText(output, options); state.messageId = ctx.callbackQuery.message.message_id; }
    else { const message = await ctx.reply(output, options); state.messageId = message.message_id; }
    sessions.set(key(ctx), state);
  }
  bot.use(async (ctx, next) => { if (ctx.chat && ctx.from && ctx.message && 'text' in ctx.message && /^\/(?:start|new|cancel)(?:@\w+)?(?:\s|$)/.test(ctx.message.text)) sessions.delete(key(ctx)); await next(); });
  bot.on('callback_query', async (ctx, next) => {
    if (!('data' in ctx.callbackQuery) || !ctx.callbackQuery.data.startsWith('rem:')) return next();
    const state = ctx.chat && ctx.from ? sessions.get(key(ctx)) : undefined;
    if (!state || ctx.callbackQuery.message?.message_id !== state.messageId || !ctx.callbackQuery.data.startsWith(`rem:${state.token}:`)) { await ctx.answerCbQuery('Այս կոճակն այլևս ակտիվ չէ։'); return; }
    const action = ctx.callbackQuery.data.slice(state.token.length + 5);
    if (action === 'back' && state.stage === 'view') { sessions.delete(key(ctx)); await ctx.answerCbQuery(); await state.onBack(ctx); return; }
    if (action === 'configure' && state.stage === 'view') { state.stage = 'mode'; state.days = []; }
    else if (action === 'disable' && state.stage === 'view') { repo.disable(state.supplierId); state.stage = 'view'; }
    else if (action === 'cancel' && state.stage !== 'view') state.stage = 'view';
    else if (action.startsWith('mode:') && state.stage === 'mode' && Object.hasOwn(modeLabels, action.slice(5))) { state.mode = action.slice(5) as Mode; state.stage = state.mode === 'interval' ? 'interval' : state.mode === 'weekdays' ? 'days' : 'date'; }
    else if (/^day:[0-6]$/.test(action) && state.stage === 'days') { const day = Number(action.slice(4)); state.days = state.days.includes(day) ? state.days.filter((d) => d !== day) : [...state.days, day]; }
    else if (action === 'daysDone' && state.stage === 'days' && state.days.length) state.stage = 'date';
    else if (action === 'keepDate' && state.stage === 'date' && repo.get(state.supplierId)) { state.anchorDate = repo.get(state.supplierId)!.schedule.anchorDate; state.preserveAnchor = true; state.stage = 'time'; }
    else if (action === 'previous' && state.stage === 'time') state.stage = 'date';
    else if (action === 'previous' && state.stage === 'date') state.stage = state.mode === 'weekdays' ? 'days' : state.mode === 'interval' ? 'interval' : 'mode';
    else { await ctx.answerCbQuery('Այս կոճակն այլևս ակտիվ չէ։'); return; }
    sessions.delete(key(ctx)); await ctx.answerCbQuery(); await render(ctx, state, true);
  });
  bot.on('text', async (ctx, next) => {
    const state = ctx.chat && ctx.from ? sessions.get(key(ctx)) : undefined;
    if (!state || !['interval', 'date', 'time'].includes(state.stage) || ctx.message.text.startsWith('/')) return next();
    const value = ctx.message.text.trim();
    if (state.stage === 'interval') {
      if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 36500) { await ctx.reply('Մուտքագրեք օրերի վավեր քանակ։'); return; }
      state.interval = Number(value); state.stage = 'date'; await render(ctx, state); return;
    }
    if (state.stage === 'date') {
      const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value);
      const year = Number(match?.[3]), month = Number(match?.[2]), day = Number(match?.[1]);
      const date = new Date(Date.UTC(year, month - 1, day));
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Yerevan', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const iso = match ? `${match[3]}-${match[2]}-${match[1]}` : '';
      if (!match || year < 100 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || iso < today) { await ctx.reply('Մուտքագրեք այսօրվա կամ ապագա վավեր ամսաթիվ՝ ՕՕ.ԱԱ.ՏՏՏՏ։'); return; }
      state.anchorDate = iso; state.preserveAnchor = false; state.stage = 'time'; await render(ctx, state); return;
    }
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) || !state.mode || ctx.chat.type !== 'private') { await ctx.reply('Մուտքագրեք վավեր ժամ՝ ԺԺ:ՐՐ, անձնական զրույցում։'); return; }
    const now = new Date();
    const localNow = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Yerevan', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    const parts = Object.fromEntries(localNow.map((part) => [part.type, part.value]));
    const today = `${parts.year}-${parts.month}-${parts.day}`;
    if (!state.anchorDate || (!state.preserveAnchor && (state.anchorDate < today || (state.anchorDate === today && value <= `${parts.hour}:${parts.minute}`)))) { await ctx.reply('Մեկնարկի ամսաթիվն ու ժամը պետք է լինեն ապագայում։'); return; }
    const base = { anchorDate: state.anchorDate, time: value };
    const schedule: ReminderSchedule = state.mode === 'interval' ? { ...base, mode: 'interval', intervalDays: state.interval! } : state.mode === 'weekdays' ? { ...base, mode: 'weekdays', weekdays: state.days } : { ...base, mode: state.mode };
    repo.save(state.supplierId, schedule, ctx.chat.id, new Date()); state.stage = 'view'; await render(ctx, state);
  });
  return { async open(ctx, supplierId, onBack) { await render(ctx, { supplierId, token: '', messageId: 0, stage: 'view', days: [], onBack }); } };
}
