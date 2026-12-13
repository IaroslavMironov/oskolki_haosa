import { openAsBlob } from 'node:fs';
import path from 'node:path';
import { call } from './http.js';
import { saveAccount } from '../secrets.js';
import { notSent } from '../publish.js';
import { readFileSync } from 'node:fs';
import { isVideo, mime, coverFile, probe, REPO } from '../media.js';
import { get } from '../db.js';

/*
 * Кнопки «слушать» — под каждым постом канала (решение Владислава 18.11: «всегда с кнопками»), адреса в текст не пишем. Ведут на последнюю вышедшую песню сайта (data.js: песня с release,
 * чья дата уже наступила) — в день нового релиза переключаются сами; вышедшей нет — на страницу артиста. Цветные — Bot API, style.
 * Пост про песню («Название» в подписи) — кнопки на неё (12.12: пост про «Бойню» вёл на «Ворожею»); её полное видео вышло на YouTube — ещё кнопка на него.
 */
export function listenButtons(now = Date.now(), text = '') {
  const w = {};
  new Function('window', readFileSync(path.join(REPO, 'data.js'), 'utf8'))(w);
  const D = Object.values(w)[0];
  const out = Object.entries(D.releases || {}).filter(([, r]) => Date.parse(r.date) <= now).sort((a, b) => Date.parse(b[1].date) - Date.parse(a[1].date));
  const has = (s) => s.links?.vk || s.links?.yandex;
  const song = D.songs.find((s) => has(s) && text.includes(`«${s.title}»`)) || (out.length ? D.songs.find((s) => s.release === out[0][0] && has(s)) : null);
  const L = song?.links || D.links || {};
  const row = [L.vk && { text: '▶ VK Музыка', url: L.vk, style: 'primary' }, L.yandex && { text: '▶ Яндекс Музыка', url: L.yandex, style: 'success' }].filter(Boolean);
  // полное видео этой песни уже вышло на YouTube — вторым рядом кнопка на него (12.12)
  const yt = song && get(`select t.url from targets t join posts p on p.id=t.post_id where t.platform='youtube' and t.format='video' and t.status='published'
    and t.url is not null and p.title like ? order by t.published_at desc limit 1`, `%«${song.title}»%`)?.url;
  const rows = [row, yt && [{ text: '▶ Смотреть на YouTube', url: yt, style: 'danger' }]].filter((r) => r?.length);
  return rows.length ? { inline_keyboard: rows } : null;
}

/*
 * Telegram-канал: бот — админ канала с правом публиковать. Bot API без библиотек.
 * Раскладка поста — как в Нейро-продюсере (src/publish/service.js, туда — из «Бот AI Алина»):
 *  2–10 файлов — альбом, подпись к первому (до 1024 знаков), длиннее — текст следом отдельным сообщением;
 *  один файл — фото/видео с подписью (до 1024), длиннее — файл, потом текст; без файлов — сообщение до 4096.
 * Ответ «не ok» — запрос отклонён, ничего не вышло; обрыв связи после отправки — «проверить вручную» (http.js).
 * Цифр просмотров Bot API не отдаёт — статистику канала смотрим в самом Telegram.
 */

const CAPTION = 1024, MESSAGE = 4096;

async function tg(token, method, payload = {}, files = []) {
  let body, headers;
  if (files.length) {
    body = new FormData();
    for (const [k, v] of Object.entries(payload)) if (v != null) body.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    for (const [field, file] of files) body.append(field, await openAsBlob(file, { type: mime(file) }), path.basename(file));
  } else { body = JSON.stringify(payload); headers = { 'content-type': 'application/json' }; }
  const { body: r } = await call(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', body, headers }, { timeout: 10 * 60_000 })
    .catch((e) => { if (e.body?.description) e.message = `Telegram ${method}: ${e.body.description}`; throw e; });
  if (!r.ok) throw notSent(`Telegram ${method}: ${r.description}`);
  return r.result;
}

export async function connectToken({ token, channel }) {
  token = String(token || '').trim();
  const ref = String(channel || '').trim().replace(/^https?:\/\/t\.me\//, '').replace(/^@/, '');
  if (!/^\d{5,}:[\w-]{30,}$/.test(token)) return { error: 'Это не похоже на ключ бота: он выглядит как 123456789:AA… (от @BotFather)' };
  if (!ref) return { error: 'Укажите канал: @имя или ссылку t.me/…' };
  try {
    const me = await tg(token, 'getMe');
    const chat = await tg(token, 'getChat', { chat_id: /^-?\d+$/.test(ref) ? ref : `@${ref}` });
    const member = await tg(token, 'getChatMember', { chat_id: chat.id, user_id: me.id });
    if (member.status !== 'administrator' || member.can_post_messages === false) {
      return { error: `Добавьте @${me.username} в администраторы канала «${chat.title}» с правом публиковать сообщения и нажмите ещё раз` };
    }
    saveAccount('telegram', { title: `${chat.title}${chat.username ? ` (@${chat.username})` : ''}`, secret: { token, chat: String(chat.id), username: chat.username || null, bot: me.username } });
    return { ok: true, title: chat.title };
  } catch (e) { return { error: `Telegram: ${e.message}` }; }
}

// Без размеров кадра Telegram показывает ролик квадратом и сплющенным (1.12) — передаём их сами
const dims = async (f) => { const v = await probe(f); return v.width ? { width: v.width, height: v.height, duration: Math.round(v.duration || 0) || null } : {}; };

async function publish({ account: acc, files, caption, cover = {} }) {
  const { token, chat, username } = acc.secret;
  const link = (m) => (username ? `https://t.me/${username}/${m.message_id}` : null);
  const kb = listenButtons(Date.now(), caption);
  // кнопки — под сообщением с подписью; у альбома их не бывает, поэтому подпись альбома с кнопками идёт отдельным сообщением
  const text = (t) => tg(token, 'sendMessage', { chat_id: chat, text: t, link_preview_options: { is_disabled: false }, ...(kb ? { reply_markup: kb } : {}) });
  let first;
  if (files.length >= 2) {
    const short = caption.length <= CAPTION && !kb;
    const media = await Promise.all(files.map(async (f, i) => ({ type: isVideo(f) ? 'video' : 'photo', media: `attach://f${i}`, ...(isVideo(f) ? { supports_streaming: true, ...(await dims(f)) } : {}), ...(i === 0 && short && caption ? { caption } : {}) })));
    [first] = await tg(token, 'sendMediaGroup', { chat_id: chat, media }, files.map((f, i) => [`f${i}`, f]));
    if (!short) await text(caption);
  } else if (files.length === 1) {
    const [f] = files, video = isVideo(f), short = caption.length <= CAPTION;
    // Обложка видео — Bot API 8.3 (sendVideo cover): своя картинка или кадр. В альбомах не ставим.
    const cov = video ? await coverFile(f, cover) : null;
    first = await tg(token, video ? 'sendVideo' : 'sendPhoto', { chat_id: chat, ...(short && caption ? { caption } : {}), ...(short && kb ? { reply_markup: kb } : {}), ...(video ? { supports_streaming: true, ...(await dims(f)) } : {}), ...(cov ? { cover: 'attach://cover' } : {}) },
      [[video ? 'video' : 'photo', f], ...(cov ? [['cover', cov]] : [])]);
    if (!short) await text(caption);
  } else first = await text(caption);
  return { id: String(first.message_id), url: link(first) };
}

/* Видео, которое человек сам прислал боту (тяжелее 50 МБ — бот загрузить не может): уже лежит в Telegram, шлём по file_id. */
export async function publishFileId({ account: acc, fileId, video = true, caption = '' }) {
  const { token, chat, username } = acc.secret;
  const kb = listenButtons(Date.now(), caption), short = caption.length <= CAPTION;
  const m = await tg(token, video ? 'sendVideo' : 'sendDocument', { chat_id: chat, [video ? 'video' : 'document']: fileId, ...(short && caption ? { caption } : {}),
    ...(short && kb ? { reply_markup: kb } : {}), ...(video ? { supports_streaming: true } : {}) });
  let captionLost = null; // ролик уже в канале — сбой подписи следом не должен вернуть пост в «ждёт» (повтор продублирует ролик)
  if (!short) await tg(token, 'sendMessage', { chat_id: chat, text: caption, ...(kb ? { reply_markup: kb } : {}) }).catch((e) => { captionLost = e.message; });
  return { id: String(m.message_id), url: username ? `https://t.me/${username}/${m.message_id}` : null, captionLost };
}

/* Проверка без публики: бот всё ещё админ канала с правом публиковать; проверочное фото — в личку проверяющему. */
async function test({ account: acc, image, me }) {
  const { token, chat } = acc.secret;
  const bot = await tg(token, 'getMe');
  const member = await tg(token, 'getChatMember', { chat_id: chat, user_id: bot.id });
  if (member.status !== 'administrator' || member.can_post_messages === false) throw notSent(`@${bot.username} больше не админ канала с правом публиковать`);
  if (!me?.tg_chat_id) return 'бот — админ канала с правом публиковать (подключите свои уведомления — пришлю проверочное фото в личку)';
  await tg(token, 'sendPhoto', { chat_id: me.tg_chat_id, caption: 'Глашатай · проверка: так фото с подписью уйдёт в канал.' }, [['photo', image]]);
  return 'бот — админ канала с правом публиковать; проверочное фото — у вас в личке';
}

async function followers(acc) {
  return { count: await tg(acc.secret.token, 'getChatMemberCount', { chat_id: acc.secret.chat }) };
}

/* Просмотры: Bot API их не отдаёт, но у открытого канала они видны на встраиваемой странице поста. «1.2K» → 1200. */
async function stats({ target, account: acc }) {
  if (!acc.secret.username) return null;
  const html = await (await fetch(`https://t.me/${acc.secret.username}/${target.remote_id}?embed=1&mode=tme`, { signal: AbortSignal.timeout(20_000) })).text();
  const raw = html.match(/tgme_widget_message_views">([^<]+)</)?.[1];
  if (!raw) return null;
  const n = parseFloat(raw.replace(',', '.')) * ({ K: 1e3, M: 1e6 }[raw.trim().slice(-1)] || 1);
  return { views: Math.round(n) };
}

export default {
  title: 'Telegram', color: '#2aabee', publish, connectToken, test, followers, stats,
  connect: 'token',
  fields: [['token', 'Ключ бота (от @BotFather)'], ['channel', 'Канал: @имя или t.me/…']],
  setup: 'Пять минут. Подойдёт тот же бот, что для уведомлений, или отдельный.',
  steps: [
    'В Telegram у <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a>: /newbot → имя «Глашатай» → скопируйте ключ (или возьмите ключ уже созданного бота).',
    'Откройте канал группы → Управление каналом → <b>Администраторы → Добавить администратора</b> → найдите бота по имени → оставьте право <b>«Публикация сообщений»</b> → Сохранить.',
    'Вставьте ниже ключ бота и канал (@имя канала или ссылку t.me/…; для закрытого канала — его id, начинается с -100) → «Подключить». Сервис сам проверит, что бот — админ с правом публиковать.',
  ],
  formats: {
    post: { title: 'Пост', auto: true, cover: ['frame', 'image'], caption: 'auto', manual: ['Скачать файлы', 'Telegram → канал → вставить файлы и подпись', 'Опубликовать и нажать «✓ Выложил»'], rules: { media: 'any', maxFiles: 10, maxMB: 50, bigToManual: true, needsText: true, maxCaption: MESSAGE },
      hint: 'Текст, фото, ролик или альбом до 10 файлов. Подпись до 1024 знаков — под файлом, длиннее — отдельным сообщением следом. Файлы до 50 МБ: тяжелее бот Telegram не отправит — тогда Глашатай пришлёт вам пакет со ссылкой на файл: ответьте на него роликом — бот выложит сам, с подписью и кнопками «слушать»; или выложите вручную (тогда без кнопок).' },
  },
};
