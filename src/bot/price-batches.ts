import { randomBytes } from 'node:crypto';
import { Markup, type Context, type Telegraf } from 'telegraf';
import type { BatchRepository } from '../features/price-list-batches/batch.repository.ts';
import { DriveRootUnavailableError, type BatchService } from '../features/price-list-batches/batch.service.ts';
import type { BatchFile } from '../features/price-list-batches/batch.types.ts';
import type { SupplierRepository } from '../features/suppliers/supplier.repository.ts';
import { downloadTelegramFile, MAX_TELEGRAM_DOWNLOAD } from '../integrations/google-drive/telegram-download.ts';
import { padToTargetWidth } from '../utils/message-width.ts';

interface State { supplierId: number; mode: 'list' | 'collect' | 'choose' | 'name' | 'confirm' | 'archive' | 'details' | 'archiveConfirm'; token: string; messageId: number; collectionMessages: Set<number>; fileOrder: Map<string, number>; notification?: ReturnType<typeof setTimeout>; files: BatchFile[]; seen: Set<number>; page: number; brand?: string; currentId?: number; onBack: (ctx: Context) => Promise<void> }
export interface BatchMenu { count(supplierId: number): number; open(ctx: Context, supplierId: number, onBack: (ctx: Context) => Promise<void>): Promise<void> }
const label = { title: '📄 Գնացուցակներ', upload: '➕ Վերբեռնել գնացուցակ', done: '✅ Վերբեռնումն ավարտված է', newBrand: '➕ Նոր ապրանքանիշ', prompt: 'Ուղարկեք փաստաթղթերը կամ լուսանկարները, ապա սեղմեք ավարտի կոճակը։', choose: 'Ընտրեք ապրանքանիշը կամ ավելացրեք նորը։', input: 'Մուտքագրեք նոր ապրանքանիշի անվանումը։', confirm: 'Փոխարինե՞լ գործող գնացուցակը։', yes: '✅ Փոխարինել', cancel: '❌ Չեղարկել', back: '⬅️ Հետ', previous: '⬅️', next: '➡️', archive: '🗂 Արխիվ', open: '📂 Բացել', empty: 'Գնացուցակներ դեռ չկան։', received: 'Ստացված ֆայլեր', invalid: 'Ուղարկեք անունով ֆայլ կամ լուսանկար՝ մինչև 20 ՄԲ։', failed: 'Վերբեռնումը չավարտվեց։ Բացեք գնացուցակները և շարունակեք վերականգնումը։', success: 'Գնացուցակը պահպանված է։', progress: 'Գնացուցակը վերբեռնվում է։ Խնդրում ենք սպասել։', stale: 'Այս կոճակն այլևս ակտիվ չէ։', duplicate: 'Այս ապրանքանիշն արդեն կա։ Ընտրեք այն ցանկից։', recover: '🔄 Շարունակել վերբեռնումը', archiveAction: '🗄 Արխիվացնել', archiveConfirm: 'Արխիվացնե՞լ այս գնացուցակը։', archiveSuccess: 'Գնացուցակն արխիվացվել է։', archiveFailed: 'Չհաջողվեց արխիվացնել գնացուցակը։ Փորձեք կրկին։', folder: '📂 Բացել թղթապանակը', conflict: 'Կան նախկին գնացուցակների տվյալներ։ Դրանք պահպանված են, սակայն տեղափոխումը դեռ չի իրականացվել։' } as const;

export function registerBatchMenu(bot: Telegraf, repo: BatchRepository, service: BatchService, suppliers: SupplierRepository): BatchMenu {
  const sessions = new Map<string, State>();
  const key = (ctx: Context) => `${ctx.chat!.id}:${ctx.from!.id}`;
  const token = () => randomBytes(6).toString('hex');
  async function render(ctx: Context, state: State, edit = false): Promise<void> {
    const supplier = suppliers.getById(state.supplierId);
    if (!supplier || supplier.archived) { sessions.delete(key(ctx)); await state.onBack(ctx); return; }
    if (state.notification) { clearTimeout(state.notification); state.notification = undefined; }
    state.token = token();
    state.collectionMessages.clear();
    const cb = (action: string) => `bt:${state.token}:${action}`;
    const rows: ReturnType<typeof Markup.button.callback>[][] = [];
    const versions = repo.list(state.supplierId);
    let body = '';
    if (state.mode === 'list') {
      const current = versions.filter((v) => v.status === 'current');
      const pending = versions.filter((v) => v.status === 'uploading');
      body = current.length ? '' : label.empty;
      for (const version of current.slice(state.page * 6, (state.page + 1) * 6)) {
        rows.push([Markup.button.callback(version.brand.slice(0, 80), cb(`details:${version.id}`))]);
      }
      if (state.page > 0) rows.push([Markup.button.callback(label.previous, cb(`page:${state.page - 1}`))]);
      if ((state.page + 1) * 6 < current.length) rows.push([Markup.button.callback(label.next, cb(`page:${state.page + 1}`))]);
      for (const version of pending.slice(0, 6)) rows.push([Markup.button.callback(`${label.recover}: ${version.brand.slice(0, 50)}`, cb(`recover:${version.id}`))]);
      if (versions.some((v) => v.status === 'archived')) rows.push([Markup.button.callback(label.archive, cb('archives'))]);
      rows.push([Markup.button.callback(label.upload, cb('upload'))], [Markup.button.callback(label.back, cb('back'))]);
    } else if (state.mode === 'details' || state.mode === 'archiveConfirm') {
      const version = versions.find((v) => v.id === state.currentId && v.status === 'current');
      if (!version) { state.mode = 'list'; state.page = 0; await render(ctx, state, edit); return; }
      body = `${version.brand}\n\n${version.folderName}${state.mode === 'archiveConfirm' ? `\n\n${label.archiveConfirm}` : ''}`;
      if (state.mode === 'details') {
        rows.push([Markup.button.url(label.folder, `https://drive.google.com/drive/folders/${encodeURIComponent(version.folderId)}`) as unknown as ReturnType<typeof Markup.button.callback>]);
        rows.push([Markup.button.callback(label.archiveAction, cb('archiveConfirm'))]);
        rows.push([Markup.button.callback(label.back, cb('list'))]);
      } else rows.push([Markup.button.callback(label.archiveAction, cb('archiveNow'))], [Markup.button.callback(label.cancel, cb('detailsBack'))]);
    } else if (state.mode === 'collect') {
      body = `${label.prompt}\n\n${label.received}: ${state.files.length}`;
      rows.push([Markup.button.callback(label.done, cb('done'))]);
      rows.push([Markup.button.callback(label.cancel, cb('list'))]);
    } else if (state.mode === 'choose') {
      body = label.choose;
      const current = versions.filter((v) => v.status === 'current');
      for (const item of current.slice(state.page * 6, (state.page + 1) * 6)) rows.push([Markup.button.callback(item.brand.slice(0, 80), cb(`brand:${item.id}`))]);
      if (state.page > 0) rows.push([Markup.button.callback(label.previous, cb(`page:${state.page - 1}`))]);
      if ((state.page + 1) * 6 < current.length) rows.push([Markup.button.callback(label.next, cb(`page:${state.page + 1}`))]);
      rows.push([Markup.button.callback(label.newBrand, cb('name'))], [Markup.button.callback(label.back, cb('collect'))], [Markup.button.callback(label.cancel, cb('list'))]);
    } else if (state.mode === 'archive') {
      const archived = versions.filter((v) => v.status === 'archived');
      body = label.archive;
      for (const version of archived.slice(state.page * 6, (state.page + 1) * 6)) rows.push([Markup.button.url(`${label.open}: ${version.folderName.slice(0, 60)}`, `https://drive.google.com/drive/folders/${encodeURIComponent(version.folderId)}`) as unknown as ReturnType<typeof Markup.button.callback>]);
      if (state.page > 0) rows.push([Markup.button.callback(label.previous, cb(`page:${state.page - 1}`))]);
      if ((state.page + 1) * 6 < archived.length) rows.push([Markup.button.callback(label.next, cb(`page:${state.page + 1}`))]);
      rows.push([Markup.button.callback(label.back, cb('list'))]);
    } else if (state.mode === 'confirm') {
      body = `${state.brand}\n\n${label.confirm}`;
      rows.push([Markup.button.callback(label.yes, cb('confirm'))], [Markup.button.callback(label.cancel, cb('list'))]);
    } else { body = label.input; rows.push([Markup.button.callback(label.cancel, cb('list'))]); }
    const name = supplier.name.slice(0, 200);
    const message = `${name}\n\n${label.title}${body ? `\n\n${body}` : ''}`;
    const entities = [{ type: 'bold' as const, offset: 0, length: name.length }, { type: 'bold' as const, offset: name.length + 2, length: label.title.length }];
    if ((state.mode === 'details' || state.mode === 'archiveConfirm') && state.brand) entities.push({ type: 'bold', offset: name.length + label.title.length + 4, length: state.brand.length });
    const options = { ...Markup.inlineKeyboard(rows), entities };
    const output = padToTargetWidth(message);
    if (edit && ctx.callbackQuery?.message) { await ctx.editMessageText(output, options); state.messageId = ctx.callbackQuery.message.message_id; }
    else { const sent = await ctx.reply(output, options); state.messageId = sent.message_id; }
    sessions.set(key(ctx), state);
  }
  async function execute(ctx: Context, state: State, versionId?: number): Promise<void> {
    const supplier = suppliers.getById(state.supplierId);
    if (!supplier || supplier.archived) { await state.onBack(ctx); return; }
    await ctx.reply(label.progress);
    try {
      const id = versionId ?? await service.reserve(state.supplierId, supplier.name, state.brand!, state.files, state.currentId ?? null);
      await service.execute(state.supplierId, id, async (file) => downloadTelegramFile(await ctx.telegram.getFileLink(file.telegramFileId), file.size));
      await ctx.reply(label.success);
    } catch (error) {
      await ctx.reply(error instanceof DriveRootUnavailableError
        ? 'Google Drive-ի հիմնական պանակը հասանելի չէ։ Ստուգեք պանակի ID-ն և հավելվածի մուտքի թույլտվությունը։'
        : label.failed);
    }
    state.mode = 'list'; state.files = []; state.page = 0; await render(ctx, state);
  }
  bot.use(async (ctx, next) => {
    if (ctx.message && 'text' in ctx.message && /^\/(?:start|new|cancel)(?:@\w+)?(?:\s|$)/.test(ctx.message.text) && ctx.chat && ctx.from) { const state = sessions.get(key(ctx)); if (state?.notification) clearTimeout(state.notification); sessions.delete(key(ctx)); }
    return next();
  });
  bot.on('callback_query', async (ctx, next) => {
    if (!('data' in ctx.callbackQuery) || !ctx.callbackQuery.data.startsWith('bt:')) return next();
    if (!ctx.chat || !ctx.from) { await ctx.answerCbQuery(label.stale); return; }
    const state = sessions.get(key(ctx));
    if (!state || !ctx.callbackQuery.message || (ctx.callbackQuery.message.message_id !== state.messageId && !(state.mode === 'collect' && state.collectionMessages.has(ctx.callbackQuery.message.message_id))) || !ctx.callbackQuery.data.startsWith(`bt:${state.token}:`)) { await ctx.answerCbQuery(label.stale); return; }
    const action = ctx.callbackQuery.data.slice(state.token.length + 4);
    const versions = repo.list(state.supplierId); let run: number | undefined; let submit = false;
    if (action === 'back' && state.mode === 'list') { sessions.delete(key(ctx)); await ctx.answerCbQuery(); await state.onBack(ctx); return; }
    if (action === 'list') { state.mode = 'list'; state.files = []; state.page = 0; }
    else if (action === 'upload' && state.mode === 'list') { state.mode = 'collect'; state.files = []; state.seen.clear(); state.fileOrder.clear(); }
    else if (action === 'collect' && state.mode === 'choose') state.mode = 'collect';
    else if (action === 'done' && state.mode === 'collect' && state.files.length) { state.mode = 'choose'; state.page = 0; }
    else if (action === 'name' && state.mode === 'choose') state.mode = 'name';
    else if (/^page:\d+$/.test(action) && ['list', 'choose', 'archive'].includes(state.mode)) { const page = Number(action.slice(5)); const count = versions.filter((v) => state.mode === 'archive' ? v.status === 'archived' : v.status === 'current').length; if (!Number.isSafeInteger(page) || page >= Math.ceil(count / 6) || Math.abs(page - state.page) !== 1) { await ctx.answerCbQuery(label.stale); return; } state.page = page; }
    else if (/^brand:[1-9]\d*$/.test(action) && state.mode === 'choose') { const item = versions.filter((v) => v.status === 'current').slice(state.page * 6, (state.page + 1) * 6).find((v) => v.id === Number(action.slice(6))); if (!item) { await ctx.answerCbQuery(label.stale); return; } state.brand = item.brand; state.currentId = item.id; state.mode = 'confirm'; }
    else if (/^details:[1-9]\d*$/.test(action) && state.mode === 'list') { const item = versions.filter((v) => v.status === 'current').slice(state.page * 6, (state.page + 1) * 6).find((v) => v.id === Number(action.slice(8))); if (!item) { await ctx.answerCbQuery(label.stale); return; } state.currentId = item.id; state.brand = item.brand; state.mode = 'details'; }
    else if (action === 'archives' && state.mode === 'list') { state.mode = 'archive'; state.page = 0; }
    else if (action === 'archiveConfirm' && state.mode === 'details') state.mode = 'archiveConfirm';
    else if (action === 'detailsBack' && state.mode === 'archiveConfirm') state.mode = 'details';
    else if (action === 'archiveNow' && state.mode === 'archiveConfirm' && state.currentId) {
      sessions.delete(key(ctx)); await ctx.answerCbQuery();
      try { await service.archive(state.supplierId, state.currentId); await ctx.reply(label.archiveSuccess); state.mode = 'list'; state.page = 0; }
      catch { await ctx.reply(label.archiveFailed); state.mode = 'details'; }
      await render(ctx, state); return;
    }
    else if (/^recover:[1-9]\d*$/.test(action) && state.mode === 'list') { const item = versions.find((v) => v.id === Number(action.slice(8)) && v.status === 'uploading'); if (!item) { await ctx.answerCbQuery(label.stale); return; } run = item.id; }
    else if (action === 'confirm' && state.mode === 'confirm') submit = true;
    else { await ctx.answerCbQuery(label.stale); return; }
    if (state.notification) { clearTimeout(state.notification); state.notification = undefined; }
    sessions.delete(key(ctx)); await ctx.answerCbQuery();
    if (submit || run !== undefined) await execute(ctx, state, run); else await render(ctx, state, true);
  });
  async function acknowledgeFile(ctx: Context, state: State): Promise<void> {
    const currentToken = state.token;
    const sent = await ctx.reply(`${label.received}: ${state.files.length}\n\n${label.prompt}`, Markup.inlineKeyboard([
      [Markup.button.callback(label.done, `bt:${currentToken}:done`)],
      [Markup.button.callback(label.cancel, `bt:${currentToken}:list`)],
    ]));
    if (sessions.get(key(ctx)) === state && state.mode === 'collect' && state.token === currentToken) state.collectionMessages.add(sent.message_id);
  }
  bot.on('document', async (ctx, next) => {
    const state = ctx.chat && ctx.from ? sessions.get(key(ctx)) : undefined;
    if (!state || state.mode !== 'collect') return next();
    const item = ctx.message.document;
    if (!item.file_name || !item.file_size || item.file_size > MAX_TELEGRAM_DOWNLOAD) { await ctx.reply(label.invalid); return; }
    if (state.seen.has(ctx.message.message_id) || state.files.some((f) => f.telegramUniqueId === item.file_unique_id)) return;
    state.seen.add(ctx.message.message_id); state.files.push({ telegramUniqueId: item.file_unique_id, telegramFileId: item.file_id, filename: item.file_name, mimeType: item.mime_type || 'application/octet-stream', size: item.file_size });
    state.fileOrder.set(item.file_unique_id, ctx.message.message_id);
    state.files.sort((a, b) => state.fileOrder.get(a.telegramUniqueId)! - state.fileOrder.get(b.telegramUniqueId)!);
    if (state.notification) clearTimeout(state.notification);
    state.notification = setTimeout(() => { state.notification = undefined; if (sessions.get(key(ctx)) === state && state.mode === 'collect') void acknowledgeFile(ctx, state).catch(() => {}); }, 1000);
  });
  bot.on('photo', async (ctx, next) => {
    const state = ctx.chat && ctx.from ? sessions.get(key(ctx)) : undefined;
    if (!state || state.mode !== 'collect') return next();
    const item = ctx.message.photo.at(-1)!;
    if (!item.file_size || item.file_size > MAX_TELEGRAM_DOWNLOAD) { await ctx.reply(label.invalid); return; }
    if (state.seen.has(ctx.message.message_id) || state.files.some((f) => f.telegramUniqueId === item.file_unique_id)) return;
    state.seen.add(ctx.message.message_id); state.files.push({ telegramUniqueId: item.file_unique_id, telegramFileId: item.file_id, filename: `photo-${item.file_unique_id}.jpg`, mimeType: 'image/jpeg', size: item.file_size });
    state.fileOrder.set(item.file_unique_id, ctx.message.message_id);
    state.files.sort((a, b) => state.fileOrder.get(a.telegramUniqueId)! - state.fileOrder.get(b.telegramUniqueId)!);
    if (state.notification) clearTimeout(state.notification);
    state.notification = setTimeout(() => { state.notification = undefined; if (sessions.get(key(ctx)) === state && state.mode === 'collect') void acknowledgeFile(ctx, state).catch(() => {}); }, 1000);
  });
  bot.on('text', async (ctx, next) => {
    const state = ctx.chat && ctx.from ? sessions.get(key(ctx)) : undefined;
    if (!state || state.mode !== 'name' || ctx.message.text.startsWith('/')) return next();
    const name = ctx.message.text.trim().normalize('NFC');
    if (!name || name.length > 100 || /[\u0000-\u001f\u007f-\u009f]/u.test(name)) { await ctx.reply(label.invalid); return; }
    if (repo.list(state.supplierId).some((v) => v.status !== 'archived' && v.brand.toLowerCase().normalize('NFC') === name.toLowerCase().normalize('NFC'))) { await ctx.reply(label.duplicate); return; }
    state.brand = name; state.currentId = undefined; sessions.delete(key(ctx)); await execute(ctx, state);
  });
  return { count(supplierId) { return repo.list(supplierId).filter((v) => v.status === 'current').length; }, async open(ctx, supplierId, onBack) { const state: State = { supplierId, mode: 'list', token: '', messageId: 0, collectionMessages: new Set(), fileOrder: new Map(), files: [], seen: new Set(), page: 0, onBack }; await render(ctx, state); } };
}
