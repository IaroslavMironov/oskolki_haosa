import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

/* Главные правила публикации на своей временной базе: площадки подменены, в сеть не ходим. */

process.env.AUTOPOST_DATA = mkdtempSync(path.join(tmpdir(), 'autopost-'));
process.env.AUTOPOST_DRY = '0';
const { run, get, now } = await import('./db.js');
const { saveAccount } = await import('./secrets.js');
const { PLATFORMS } = await import('./platforms/index.js');
const { publishDue, recoverInterrupted, problems, notSent } = await import('./publish.js');
const { REPO } = await import('./media.js');

const clip = path.join(process.env.AUTOPOST_DATA, 'media', 'clip.mp4');
const wide = path.join(process.env.AUTOPOST_DATA, 'media', 'wide.mp4');
for (const [f, s] of [[clip, '108x192'], [wide, '192x108']]) {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=c=black:s=${s}:d=4`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', f]);
}
const rel = (f) => path.relative(REPO, f);
saveAccount('youtube', { title: 'тест', secret: {} });

const realYoutube = { publish: PLATFORMS.youtube.publish, finish: PLATFORMS.youtube.finish };
let calls = 0, behaviour = () => ({ id: 'v1', url: 'https://youtube.com/shorts/v1' });
PLATFORMS.youtube.publish = async (ctx) => { calls++; return behaviour(ctx); };

function target({ at = now(), media = [rel(clip)], caption = 'подпись', status = 'scheduled', approved = true } = {}) {
  const pid = Number(run("insert into posts (title, kind, caption, media, approved_at) values ('тест','video',?,?,?)", caption, JSON.stringify(media), approved ? now() : null).lastInsertRowid);
  return Number(run("insert into targets (post_id, platform, format, planned_at, status) values (?, 'youtube', 'short', ?, ?)", pid, at, status).lastInsertRowid);
}
const T = (id) => get('select * from targets where id=?', id);

test('пора — публикует один раз и сохраняет ссылку', async () => {
  const id = target();
  calls = 0;
  await publishDue();
  await publishDue();
  assert.equal(calls, 1);
  assert.equal(T(id).status, 'published');
  assert.equal(T(id).url, 'https://youtube.com/shorts/v1');
});

test('не утверждённый человеком пост не публикуется, даже если стоит в очереди', async () => {
  const id = target({ approved: false });
  calls = 0;
  await publishDue();
  assert.equal(calls, 0);
  assert.equal(T(id).status, 'failed');
  assert.match(T(id).error, /не утверждён/);
  assert.match((await problems({ ...T(id) })).join(), /не утверждён/);
});

test('опоздание больше 6 часов — не публикует', async () => {
  const id = target({ at: new Date(Date.now() - 7 * 3600e3).toISOString() });
  calls = 0;
  await publishDue();
  assert.equal(calls, 0);
  assert.equal(T(id).status, 'failed');
});

test('«точно не отправилось» — повтор с паузой, после трёх попыток — ошибка', async () => {
  const id = target();
  behaviour = () => { throw notSent('нет связи'); };
  await publishDue();
  assert.equal(T(id).status, 'scheduled');
  assert.equal(T(id).attempts, 1);
  await publishDue(); // пауза ещё не прошла — не трогает
  assert.equal(T(id).attempts, 1);
  run("update targets set updated_at='2000-01-01T00:00:00Z', planned_at=? where id=?", now(), id);
  await publishDue();
  run("update targets set updated_at='2000-01-01T00:00:00Z' where id=?", id);
  await publishDue();
  assert.equal(T(id).status, 'failed');
  assert.equal(T(id).attempts, 3);
  behaviour = () => ({ id: 'v1' });
});

test('оборвалось посреди отправки — «проверить вручную», без повтора', async () => {
  const id = target();
  behaviour = () => { throw new Error('связь оборвалась'); };
  calls = 0;
  await publishDue();
  await publishDue();
  assert.equal(T(id).status, 'unknown');
  assert.equal(calls, 1);
  behaviour = () => ({ id: 'v1' });
});

test('упал процесс во время отправки — после перезапуска «проверить вручную»', () => {
  const id = target({ status: 'publishing' });
  recoverInterrupted();
  assert.equal(T(id).status, 'unknown');
});

test('проверка файлов: горизонтальный ролик и длинная подпись не проходят в Shorts', async () => {
  const bad = await problems({ platform: 'youtube', format: 'short', mode: 'auto', post_id: 0 }, { title: 't', media: [rel(wide)], caption: 'я'.repeat(3000) });
  assert.ok(bad.some((x) => x.includes('не вертикальный')));
  assert.ok(bad.some((x) => x.includes('подпись длиннее')));
  const tags = await problems({ platform: 'instagram', format: 'reels', mode: 'auto', post_id: 0 }, { media: [rel(clip)], caption: 'песня #a #b #c #d #e #е6', cover_sec: 1 });
  assert.ok(tags.some((x) => /хэштегов 6/.test(x)), 'больше 5 хэштегов в Instagram — ошибка');
  const again = await problems({ platform: 'youtube', format: 'short', mode: 'auto', post_id: 0, status: 'draft', remote_id: 'V' }, { title: 't', media: [rel(clip)], caption: 'ок' });
  assert.ok(again.some((x) => /уже загружен/.test(x)), 'скрытый ролик сняли с очереди — второй раз не загружаем');
  const ok = await problems({ platform: 'youtube', format: 'short', mode: 'auto', post_id: 0 }, { title: 't', media: [rel(clip)], caption: 'ок' });
  assert.deepEqual(ok, []);
});

test('вручную — в срок становится «выложить вручную», площадку не трогает', async () => {
  const id = target();
  run("update targets set mode='manual' where id=?", id);
  calls = 0;
  await publishDue();
  assert.equal(calls, 0);
  assert.equal(T(id).status, 'due');
});

test('вход: верный пароль даёт сессию, неверный — нет, смена пароля выкидывает старые сессии', async () => {
  const { hashPassword, login, userOf, changePassword } = await import('./auth.js');
  run("insert into users (login, name, pass) values ('yaroslav', 'Ярослав', ?)", await hashPassword('секрет-123'));
  assert.equal(await login('yaroslav', 'не тот'), null);
  assert.equal(await login('nobody', 'секрет-123'), null);
  const s = await login('Yaroslav ', 'секрет-123');
  const req = { headers: { cookie: `glashatai=${s.token}` } };
  assert.equal(userOf(req).name, 'Ярослав');
  assert.equal(userOf({ headers: { cookie: 'glashatai=подделка' } }), null);
  assert.ok((await changePassword(userOf(req).id, 'не тот', 'новый-пароль')).error);
  assert.ok((await changePassword(userOf(req).id, 'секрет-123', 'новый-пароль')).ok);
  assert.equal(userOf(req), null);
  assert.ok(await login('yaroslav', 'новый-пароль'));
});

test('Telegram: альбом с длинной подписью — альбом и текст следом; одно фото — с подписью', async () => {
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const method = String(url).split('/').pop();
    const body = opts.body instanceof FormData ? Object.fromEntries([...opts.body.keys()].map((k) => [k, typeof opts.body.get(k) === 'string' ? opts.body.get(k) : 'FILE'])) : JSON.parse(opts.body);
    sent.push({ method, body });
    const result = method === 'sendMediaGroup' ? [{ message_id: 7 }, { message_id: 8 }] : { message_id: 9 };
    return new Response(JSON.stringify({ ok: true, result }), { status: 200 });
  };
  try {
    const img = path.join(process.env.AUTOPOST_DATA, 'media', 'p.jpg');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', '-y', img]);
    const acc = { secret: { token: 't', chat: '-1001', username: 'oskolki' } };
    const r = await PLATFORMS.telegram.publish({ account: acc, files: [img, img, img], caption: 'я'.repeat(1500) });
    assert.deepEqual(sent.map((s) => s.method), ['sendMediaGroup', 'sendMessage']);
    assert.equal(JSON.parse(sent[0].body.media)[0].caption, undefined);
    assert.equal(r.url, 'https://t.me/oskolki/7');
    sent.length = 0;
    await PLATFORMS.telegram.publish({ account: acc, files: [img], caption: 'коротко' });
    assert.deepEqual(sent.map((s) => [s.method, s.body.caption]), [['sendPhoto', 'коротко']]);
  } finally { globalThis.fetch = realFetch; }
});

test('задачи после публикации: комментарий оставлен сам → задач нет (закрепляет человек без напоминаний); не пустили → ручная задача', async () => {
  const left = (id) => JSON.parse(T(id).tasks).filter((x) => !x.done).map((x) => x.key);
  const a = target();
  run("update posts set comment='слушать в профиле' where id=(select post_id from targets where id=?)", a);
  const said = [];
  PLATFORMS.youtube.comment = async ({ text }) => { said.push(text); };
  await publishDue();
  assert.deepEqual(said, ['слушать в профиле']);
  assert.deepEqual(left(a), []);

  const b = target();
  run("update posts set comment='слушать в профиле' where id=(select post_id from targets where id=?)", b);
  PLATFORMS.youtube.comment = async () => { throw new Error('нет права'); };
  await publishDue();
  assert.equal(T(b).status, 'published');
  assert.deepEqual(left(b), ['comment']);
  assert.match(JSON.parse(T(b).tasks)[0].note, /нет права/);
});

test('обложка не встала — ролик скрыт («ждёт»), Глашатай сам повторяет и открывает; комментарий — после открытия', async () => {
  const id = target();
  run("update posts set comment='слушать в профиле', cover_sec=1 where id=(select post_id from targets where id=?)", id);
  behaviour = () => ({ id: 'v9', url: 'https://youtube.com/shorts/v9', pending: true, coverPending: true, note: 'ролик загружен скрытым' });
  const said = [];
  PLATFORMS.youtube.comment = async ({ text }) => { said.push(text); };
  let tries = 0, fail = true;
  PLATFORMS.youtube.finish = async ({ target: t }) => { tries++; assert.equal(t.remote_id, 'v9'); if (fail) throw new Error('нет связи'); return { url: 'https://youtube.com/shorts/v9' }; };
  try {
    await publishDue();
    assert.equal(T(id).status, 'due');
    assert.equal(T(id).url, 'https://youtube.com/shorts/v9');
    assert.deepEqual(said, [], 'комментарий под скрытым роликом не оставляем');
    await publishDue();
    assert.equal(tries, 0, 'повтор не чаще раза в 10 минут');
    const old = () => run('update targets set updated_at=? where id=?', new Date(Date.now() - 11 * 60_000).toISOString(), id);
    old(); await publishDue();
    assert.equal(tries, 1);
    assert.equal(T(id).status, 'due');
    assert.match(T(id).error, /нет связи/);
    fail = false; old(); await publishDue();
    assert.equal(T(id).status, 'published');
    assert.deepEqual(said, ['слушать в профиле']);
    assert.deepEqual(JSON.parse(T(id).tasks).filter((x) => !x.done), []);
    // не получается 12 часов (или ошибка, которую повтор не исправит) — одно сообщение человеку и больше не повторяем
    const g = target({ at: new Date(Date.now() - 13 * 3600e3).toISOString(), status: 'draft' });
    run("update targets set status='due', mode='auto', remote_id='v10', updated_at=? where id=?", new Date(Date.now() - 11 * 60_000).toISOString(), g);
    fail = true; tries = 0;
    await publishDue();
    assert.equal(tries, 1);
    assert.ok(T(g).reminded_at, 'сдались — отмечено');
    run('update targets set updated_at=? where id=?', new Date(Date.now() - 11 * 60_000).toISOString(), g);
    await publishDue();
    assert.equal(tries, 1, 'после «сдались» не повторяем');
  } finally {
    behaviour = () => ({ id: 'v1', url: 'https://youtube.com/shorts/v1' });
    PLATFORMS.youtube.finish = realYoutube.finish;
    delete PLATFORMS.youtube.comment;
  }
});

test('YouTube по-настоящему: с обложкой грузит скрытым; обложку не пустили — ролик остаётся скрытым, без повторной загрузки', async () => {
  const realFetch = globalThis.fetch, seen = [], up = [];
  globalThis.fetch = async (url, o = {}) => {
    const u = String(url);
    if (u.includes('resumable')) { seen.push(JSON.parse(o.body).status.privacyStatus); return new Response('{}', { headers: { location: 'https://up/s' } }); }
    if (u === 'https://up/s') return Response.json({ id: 'V' });
    if (u.includes('processingDetails')) return Response.json({ items: [{ processingDetails: { processingStatus: 'succeeded' } }] });
    if (u.includes('thumbnails')) return Response.json({ error: { message: 'нет расширенных функций' } }, { status: 403 });
    seen.push(`лишний запрос ${u}`); return Response.json({});
  };
  try {
    const r = await realYoutube.publish({ account: { secret: { access: 'a', until: Date.now() + 1e6 } }, files: [clip], caption: 'тест', title: 'Т', progress: () => {},
      uploaded: (x) => up.push(x.id), cover: { sec: 1 } });
    assert.deepEqual(seen, ['private'], 'загружен скрытым и не открыт');
    assert.deepEqual(up, ['V'], 'id запомнен сразу после загрузки');
    assert.equal(r.pending, true); assert.equal(r.coverPending, true); assert.equal(r.permanent, true);
  } finally { globalThis.fetch = realFetch; }
});

test('YouTube: открывая ролик после обложки, не сбрасывает встраивание и счётчик лайков', async () => {
  // videos.update заменяет status целиком: без embeddable/publicStatsViewable YouTube ставит false («Бойня» 12.12 не встраивалась)
  const realFetch = globalThis.fetch; let put;
  globalThis.fetch = async (url, o = {}) => {
    const u = String(url);
    if (u.includes('processingDetails')) return Response.json({ items: [{ processingDetails: { processingStatus: 'succeeded' } }] });
    if (u.includes('part=status')) { put = JSON.parse(o.body).status; return Response.json({}); }
    return Response.json({});
  };
  try {
    await realYoutube.finish({ access: 'a', id: 'V', file: clip, cover: { sec: 1 }, format: 'video' });
    assert.equal(put.privacyStatus, 'public');
    assert.equal(put.embeddable, true); assert.equal(put.publicStatsViewable, true); assert.equal(put.selfDeclaredMadeForKids, false);
  } finally { globalThis.fetch = realFetch; }
});

test('YouTube: полное видео — обычным видео на канал (ссылка youtu.be), горизонтальное проходит проверку', async () => {
  const realFetch = globalThis.fetch, seen = [];
  globalThis.fetch = async (url, o = {}) => {
    const u = String(url);
    if (u.includes('resumable')) { seen.push(JSON.parse(o.body).status.privacyStatus); return new Response('{}', { headers: { location: 'https://up/s' } }); }
    if (u === 'https://up/s') return Response.json({ id: 'W' });
    seen.push(`лишний запрос ${u}`); return Response.json({});
  };
  try {
    const r = await realYoutube.publish({ account: { secret: { access: 'a', until: Date.now() + 1e6 } }, format: 'video', files: [wide], caption: 'песня', title: 'Т', progress: () => {} });
    assert.deepEqual(seen, ['public']);
    assert.equal(r.url, 'https://youtu.be/W');
  } finally { globalThis.fetch = realFetch; }
  assert.deepEqual(await problems({ platform: 'youtube', format: 'video', mode: 'auto', post_id: 0 }, { title: 't', media: [rel(wide)], caption: 'ок' }), []);
});

test('Период аналитики: по умолчанию 30 дней, будущее обрезается, даты меняются местами; публикации — только за период', async () => {
  const { period, analyticsState } = await import('./analytics.js');
  const t = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const d = period();
  assert.equal(d.to, t); assert.equal(d.group, 'day');
  assert.equal((Date.parse(d.to) - Date.parse(d.from)) / 864e5, 29);
  assert.deepEqual(period({ from: '2026-11-20', to: '2026-11-10', group: 'week' }), { from: '2026-11-10', to: '2026-11-20', group: 'week' });
  assert.equal(period({ from: 'вчера', to: '2999-01-01' }).to, t);
  assert.equal(period({ from: '2026-02-31', to: '2026-03-10' }).from, '2026-02-09', 'несуществующая дата — как не указанная');
  const pid = Number(run("insert into posts (title, kind, caption, media) values ('период','text','','[]')").lastInsertRowid);
  for (const at of ['2026-11-09T20:59:00.000Z', '2026-11-09T21:00:00.000Z', '2026-11-20T20:59:00.000Z', '2026-11-20T21:00:00.000Z'])
    run("insert into targets (post_id, platform, format, planned_at, mode, status, published_at) values (?,?,?,?,?,?,?)", pid, 'telegram', 'post', at, 'auto', 'published', at);
  const got = analyticsState(period({ from: '2026-11-10', to: '2026-11-20' })).posts.filter((p) => p.post_id === pid).map((p) => p.published_at).sort();
  assert.deepEqual(got, ['2026-11-09T21:00:00.000Z', '2026-11-20T20:59:00.000Z'], 'границы — полночь по Москве');
});

test('Метрика: «соцсети» раскладываются по сетям, пустые метки отброшены; без токена — «не подключено»', async () => {
  const { siteState } = await import('./analytics.js');
  const { saveSetting } = await import('./secrets.js');
  assert.deepEqual(await siteState(true), { connected: false });
  saveSetting('METRIKA_TOKEN', 't');
  const rows = { 'ym:s:date': [[null, '2026-11-17', 5, 4], [null, '2026-11-18', 9, 7]], 'ym:s:lastTrafficSource': [['social', 'Переходы из социальных сетей', 8], ['direct', 'Прямые заходы', 6]],
    'ym:s:lastSocialNetwork': [['vk', 'ВКонтакте', 5], ['tg', 'Telegram', 3]], 'ym:s:lastUTMSource': [[null, null, 10], ['tiktok', 'tiktok', 4]],
    'ym:el:URL': [[null, 'https://music.yandex.ru/artist/1', 3], [null, 'https://vk.ru/artist/2', 2], [null, 'https://vk.ru/oskolki_haosa', 4], [null, 'https://music.yandex.ru/album/9', 1]] };
  rows['ym:s:startOfWeek'] = [[null, '2026-11-16', 14, 9]];
  const real = globalThis.fetch, asked = [];
  globalThis.fetch = async (url) => {
    const q = new URL(url).searchParams, d = q.get('dimensions'); asked.push([d, q.get('date1'), q.get('date2')]);
    return { ok: true, json: async () => ({ data: rows[d].map(([id, name, ...n]) => ({ dimensions: [{ id, name }], metrics: n })), totals: /date|Week/.test(d) ? [14, 9] : [] }) };
  };
  try {
    const { period } = await import('./analytics.js');
    const s = await siteState(true, period({ from: '2026-11-16', to: '2026-11-18' }));
    assert.ok(asked.every(([, a, b]) => a === '2026-11-16' && b === '2026-11-18'), 'все запросы — за выбранный период');
    assert.deepEqual(s.sources, [{ name: 'Прямые заходы', visits: 6 }, { name: 'ВКонтакте', visits: 5 }, { name: 'Telegram', visits: 3 }]);
    assert.deepEqual(s.utm, [{ name: 'tiktok', visits: 4 }]);
    assert.deepEqual(s.days.map((d) => [d.day, d.users]), [['2026-11-16', 0], ['2026-11-17', 4], ['2026-11-18', 7]], 'день без визитов — ноль, а не пропуск');
    assert.equal(s.users, 9); // итог за период из Метрики, а не 4+7
    const w = await siteState(false, period({ from: '2026-11-18', to: '2026-11-24', group: 'week' }));
    assert.deepEqual(w.days.map((d) => [d.day, d.visits]), [['2026-11-16', 14], ['2026-11-23', 0]], 'недели с понедельника');
    rows['ym:s:startOfWeek'] = [[null, '2026-11-18', 14, 9]]; // неполную первую неделю Метрика может подписать датой начала периода
    const w2 = await siteState(true, period({ from: '2026-11-18', to: '2026-11-24', group: 'week' }));
    assert.equal(w2.days[0].visits, 14, 'неполная неделя не теряется');
    assert.deepEqual(s.links, [{ name: 'Яндекс Музыка', clicks: 4, listen: true }, { name: 'Сообщество VK', clicks: 4, listen: false }, { name: 'VK Музыка', clicks: 2, listen: true }]);
  } finally { globalThis.fetch = real; }
});

test('VK: ручной пост находится на стене по времени, цифры и охват — ключом администратора; чужой (уже привязанный) не берётся', async () => {
  const { saveAccount } = await import('./secrets.js');
  saveAccount('vk', { title: 'тест', secret: { token: 'community', gid: '7' } });
  saveAccount('vkid', { title: 'админ', secret: { access: 'admin', until: Date.now() + 3600e3 } });
  const plan = Date.parse('2026-11-20T16:00:00Z') / 1000;
  const mk = (planned, published) => Number(run("insert into targets (post_id, platform, format, planned_at, mode, status, published_at) values (?,?,?,?,?,?,?)",
    Number(run("insert into posts (title, kind, caption, media) values ('vk','image','','[]')").lastInsertRowid), 'vk', 'post', planned, 'manual', 'published', published).lastInsertRowid);
  const a = mk('2026-11-20T16:00:00.000Z', '2026-11-20T17:00:00.000Z');
  const real = globalThis.fetch, seen = [];
  globalThis.fetch = async (url, init) => {
    const m = String(url).split('/').pop(), p = new URLSearchParams(init.body);
    seen.push([m, p.get('access_token')]);
    const R = { 'wall.get': { items: [{ id: 50, date: plan - 9 * 3600 }, { id: 51, date: plan + 600, views: { count: 120 }, likes: { count: 7 }, comments: { count: 2 }, reposts: { count: 1 } }, { id: 52, date: plan + 5 * 3600 }] },
      'stats.getPostReach': [{ reach_total: 300, reach_subscribers: 40 }] }[m];
    return { ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ response: R }), text: async () => JSON.stringify({ response: R }) };
  };
  try {
    const { PLATFORMS } = await import('./platforms/index.js');
    const s = await PLATFORMS.vk.stats({ target: get('select * from targets where id=?', a), account: { secret: { token: 'community', gid: '7' } } });
    assert.deepEqual(s, { views: 120, likes: 7, comments: 2, shares: 1, reach: 300, reach_subscribers: 40 });
    assert.equal(get('select remote_id from targets where id=?', a).remote_id, 'wall-7_51'); // ближайший к плану, не «за 9 часов до»
    assert.ok(seen.every(([, t]) => t === 'admin'), 'статистика — только ключом администратора');
    const b = mk('2026-11-20T16:00:00.000Z', '2026-11-20T22:00:00.000Z'); // отметили «выложил» позже — пост 52 в окне
    await PLATFORMS.vk.stats({ target: get('select * from targets where id=?', b), account: { secret: { gid: '7' } } });
    assert.equal(get('select remote_id from targets where id=?', b).remote_id, 'wall-7_52'); // 51 уже занят
    // выложили утром, за 9 часов до плана, и сразу отметили (21.11 так и было) — находим по «✓ Выложил»
    const c = mk('2026-11-20T16:00:00.000Z', new Date((plan - 9 * 3600 + 1800) * 1000).toISOString());
    await PLATFORMS.vk.stats({ target: get('select * from targets where id=?', c), account: { secret: { gid: '7' } } });
    assert.equal(get('select remote_id from targets where id=?', c).remote_id, 'wall-7_50'); // за 9 часов до плана, но сразу перед «✓ Выложил»
  } finally { globalThis.fetch = real; }
});

test('Telegram: кнопки «слушать» — на песню из подписи, иначе на последнюю вышедшую, до её выхода — на артиста', async () => {
  const { listenButtons } = await import('./platforms/telegram.js');
  const urls = (kb) => kb.inline_keyboard[0].map((b) => b.url);
  assert.deepEqual(urls(listenButtons(Date.parse('2026-11-10T00:00:00+03:00'))), ['https://vk.ru/artist/140998448072937514', 'https://music.yandex.ru/artist/25736211']);
  const after = listenButtons(Date.parse('2026-11-19T00:00:00+03:00'));
  assert.deepEqual(urls(after), ['https://vk.ru/audio-2001896757_156896757', 'https://music.yandex.ru/album/44980597/track/158332125']);
  assert.deepEqual(after.inline_keyboard[0].map((b) => b.style), ['primary', 'success']);
  // пост про песню — кнопки на неё, а не на последний релиз
  assert.deepEqual(urls(listenButtons(Date.parse('2026-12-12T19:00:00+03:00'), 'Сегодня — «Багровая бойня» целиком')),
    ['https://vk.ru/audio-2001896757_148758700', 'https://music.yandex.ru/album/41566411/track/150220946']);
  // полное видео песни уже вышло на YouTube — второй ряд: кнопка на него
  const pid = Number(run("insert into posts (title, kind, caption, media) values ('YouTube: «Багровая бойня» — песня целиком с текстом', 'video', '', '[]')").lastInsertRowid);
  run("insert into targets (post_id, platform, format, planned_at, status, url, published_at) values (?, 'youtube', 'video', ?, 'published', 'https://youtu.be/abc', ?)", pid, now(), now());
  const kb = listenButtons(Date.now(), 'Сегодня — «Багровая бойня» целиком');
  assert.deepEqual(kb.inline_keyboard[1].map((b) => b.url), ['https://youtu.be/abc']);
  assert.equal(listenButtons(Date.now(), 'про «Рыжий мех»').inline_keyboard.length, 1);
});

test('Ворожея отвечает: на слово «расклад» — случайная карта', async () => {
  const { asksReading, replyText } = await import('./oracle.js');
  assert.deepEqual(['расклад', 'Расклад!', 'сделай мне расклад 🔮', 'РАСКЛАДА', '2', 'карта', 'песня «Расклад» просто огонь, слушаю уже третий день подряд и не надоедает'].map(asksReading),
    [true, true, true, true, false, false, false]);
  const ctx = { deck: [{ card: 'А', text: 'а' }, { card: 'Б', text: 'б' }, { card: 'В', text: 'в' }, { card: 'Г', text: 'г' }] };
  const r = replyText(ctx, () => 0.6);
  assert.equal(r.card, 3); assert.match(r.text, /Твоя карта — «В»\.\n«в»$/);
});

test('Instagram Reels без обложки в очередь не встаёт', async () => {
  const pid = Number(run("insert into posts (title, kind, caption, media, approved_at) values ('reel','video','подпись',?,?)", JSON.stringify([rel(clip)]), now()).lastInsertRowid);
  const t = { post_id: pid, platform: 'instagram', format: 'reels', mode: 'auto', planned_at: now() };
  assert.ok((await problems(t)).some((x) => /выберите обложку/.test(x)));
  run('update posts set cover_sec=1 where id=?', pid);
  assert.ok(!(await problems(t)).some((x) => /выберите обложку/.test(x)));
});

test('ручные (VK, TikTok): в срок — пакет в бота один раз; из очереди → «ждёт вас», черновик VK остаётся черновиком', async () => {
  const { remindManual } = await import('./publish.js');
  const mk = (status, at, format = 'post', platform = 'vk') => {
    const pid = Number(run("insert into posts (title, kind, caption, media) values ('ручной','text','подпись','[]')").lastInsertRowid);
    return Number(run('insert into targets (post_id, platform, format, planned_at, mode, status) values (?,?,?,?,?,?)', pid, platform, format, at, 'manual', status).lastInsertRowid);
  };
  const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
  const a = mk('draft', ago(0.5)), b = mk('scheduled', ago(0.2), 'draft', 'tiktok'), old = mk('draft', ago(30)), later = mk('draft', new Date(Date.now() + 3600e3).toISOString());
  await remindManual();
  const T = (id) => get('select status, reminded_at from targets where id=?', id);
  assert.equal(T(a).status, 'draft'); assert.ok(T(a).reminded_at);
  assert.equal(T(b).status, 'due'); assert.ok(T(b).reminded_at);
  assert.ok(T(old).reminded_at, 'старое помечено, но не шлётся');
  assert.equal(T(later).reminded_at, null, 'будущее не трогаем');
  // 14.12: припев «Трона» перенесли с 13.12 на 14.12 — пакет 13-го уже был, в новое время не пришёл
  const moved = mk('draft', ago(0.1), 'clip');
  run('update targets set reminded_at=? where id=?', ago(24), moved);
  await remindManual();
  assert.ok(T(moved).reminded_at > ago(0.1), 'перенесли на другое время — пакет уходит снова');
  const sent = T(moved).reminded_at; await remindManual();
  assert.equal(T(moved).reminded_at, sent, 'в своё время — один раз');
});

test('пакет не ушёл из-за сети (9.12: прокси моргнул в 10:00) — Глашатай повторяет через 2 минуты, а не молчит', async () => {
  const { remindManual } = await import('./publish.js');
  const { saveSetting } = await import('./secrets.js');
  saveSetting('TG_BOT_TOKEN', '1:x'); saveSetting('TG_CHAT_ID', '777');
  const pid = Number(run("insert into posts (title, kind, caption, media) values ('сеть','text','подпись','[]')").lastInsertRowid);
  const id = Number(run("insert into targets (post_id, platform, format, planned_at, mode, status) values (?, 'tiktok', 'draft', ?, 'manual', 'draft')", pid, now()).lastInsertRowid);
  const R = () => get('select reminded_at, attempts from targets where id=?', id);
  const real = globalThis.fetch; let calls = 0;
  globalThis.fetch = async () => { calls++; throw new TypeError('fetch failed'); };
  try {
    await remindManual();
    assert.equal(R().reminded_at, null, 'не отмечен отправленным'); assert.equal(R().attempts, 1);
    calls = 0; await remindManual();
    assert.equal(calls, 0, 'сразу не долбим — ждём 2 минуты');
    run('update targets set updated_at=? where id=?', new Date(Date.now() - 3 * 60e3).toISOString(), id);
    globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, result: { message_id: 5 } }));
    await remindManual();
    assert.ok(R().reminded_at, 'со второй попытки ушёл');
  } finally { globalThis.fetch = real; saveSetting('TG_BOT_TOKEN', ''); saveSetting('TG_CHAT_ID', ''); }
});

test('повтор пакета — только в чат, куда не дошло; ошибка не сети (файл пропал) — не повторяется', async () => {
  const { remindManual } = await import('./publish.js');
  const { saveSetting } = await import('./secrets.js');
  saveSetting('TG_BOT_TOKEN', '1:x'); saveSetting('TG_CHAT_ID', '777');
  run("update users set tg_chat_id=null"); run("insert into users (login, name, pass, tg_chat_id) values ('chat555', 'Чат', 'x', '555')");
  const mk = (media) => { const pid = Number(run("insert into posts (title, kind, caption, media) values ('два чата','text','подпись',?)", JSON.stringify(media)).lastInsertRowid);
    return Number(run("insert into targets (post_id, platform, format, planned_at, mode, status) values (?, 'tiktok', 'draft', ?, 'manual', 'draft')", pid, now()).lastInsertRowid); };
  const real = globalThis.fetch; const to = [];
  const ok = () => new Response(JSON.stringify({ ok: true, result: { message_id: 5 } }));
  try {
    const id = mk([]);
    globalThis.fetch = async (u, o) => { const c = JSON.parse(o.body).chat_id; to.push(c); if (c === '777') throw new TypeError('fetch failed'); return ok(); };
    await remindManual();
    assert.equal(T(id).attempts, 1);
    run('update targets set updated_at=? where id=?', new Date(Date.now() - 3 * 60e3).toISOString(), id);
    to.length = 0; globalThis.fetch = async (u, o) => { to.push(JSON.parse(o.body).chat_id); return ok(); };
    await remindManual();
    assert.deepEqual([...new Set(to)], ['777'], 'в 555 уже дошло — второй раз не шлём');
    assert.deepEqual(JSON.parse(T(id).tg_msgs).map(([c]) => c).sort(), ['555', '777'], 'кнопки «✓ Выложил» в обоих чатах');
    const gone = mk(['media/нет-такого-файла.mp4']);
    await remindManual();
    assert.ok(T(gone).reminded_at, 'файла нет — не сеть, повтора не ждём'); assert.ok(!T(gone).attempts);
  } finally { globalThis.fetch = real; saveSetting('TG_BOT_TOKEN', ''); saveSetting('TG_CHAT_ID', ''); run("delete from users where login='chat555'"); }
});

test('«Утвердить неделю»: черновики ближайших 7 дней — утверждены и в очереди; без файла, дальше недели и с ошибкой — остаются черновиками', async () => {
  const { approveWeek } = await import('./server.js');
  saveAccount('telegram', { title: 'канал', secret: { token: '1:x', chat: '-100', username: 'oskolki' } });
  const mk = (title, days, note = '', file = rel(clip)) => {
    const pid = Number(run('insert into posts (title, kind, caption, media, note) values (?,?,?,?,?)', title, 'video', 'подпись', JSON.stringify([file]), note).lastInsertRowid);
    return Number(run("insert into targets (post_id, platform, format, planned_at, status) values (?, 'telegram', 'post', ?, 'draft')", pid, new Date(Date.now() + days * 864e5).toISOString()).lastInsertRowid);
  };
  run("update targets set status='cancelled' where status='draft'"); // черновики других тестов не мешают счёту
  const ok = mk('неделя', 3), far = mk('дальше', 9), nofile = mk('без файла', 2, 'НУЖЕН ФАЙЛ: ролик'), bad = mk('файл пропал', 1, '', 'нет-такого.mp4'), past = mk('прошёл', -1);
  const r = await approveWeek('Владислав');
  assert.equal(T(past).status, 'draft', 'прошедший черновик не трогаем');
  assert.equal(T(ok).status, 'scheduled'); assert.ok(get('select approved_at from posts where id=?', T(ok).post_id).approved_at);
  assert.equal(T(far).status, 'draft'); assert.equal(get('select approved_at from posts where id=?', T(far).post_id).approved_at, null);
  assert.equal(T(nofile).status, 'draft');
  assert.equal(T(bad).status, 'draft'); assert.ok(r.errors.some((e) => /файл пропал/.test(e)), 'ошибка названа');
  assert.equal(get('select approved_at from posts where id=?', T(bad).post_id).approved_at, null, 'не встал в очередь — не утверждён');
  assert.equal(r.queued, 1);
});

test('Telegram: файл тяжелее 50 МБ — не ошибка, а пакет в бот со ссылкой на полный файл; лёгкий уходит как был', async () => {
  const { remindManual } = await import('./publish.js');
  const { saveSetting } = await import('./secrets.js');
  const { truncateSync, copyFileSync } = await import('node:fs');
  const heavy = path.join(process.env.AUTOPOST_DATA, 'media', 'heavy.mp4');
  copyFileSync(clip, heavy); truncateSync(heavy, 60 * 1048576); // 60 МБ (дописаны нули) — ffprobe по-прежнему видит ролик
  saveAccount('telegram', { title: 'канал', secret: { token: '1:x', chat: '-100', username: 'oskolki' } });
  saveSetting('TG_BOT_TOKEN', '1:x'); saveSetting('TG_CHAT_ID', '777');
  saveSetting('MEDIA_PUBLIC_URL', ''); saveSetting('MEDIA_SCP_TARGET', ''); process.env.PUBLIC_URL = 'https://кабинет.test';
  const pid = Number(run("insert into posts (title, kind, caption, media, approved_at) values ('тяжёлый','video','подпись к премьере',?,?)", JSON.stringify([rel(heavy)]), now()).lastInsertRowid);
  const id = Number(run("insert into targets (post_id, platform, format, planned_at, status) values (?, 'telegram', 'post', ?, 'scheduled')", pid, now()).lastInsertRowid);
  assert.deepEqual(await problems(T(id)), [], 'тяжёлый файл не мешает утвердить и поставить в очередь');
  const calls = [], forms = [], real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push([String(url).split('/').pop(), init.body instanceof FormData ? (forms.push(init.body), 'FILE') : JSON.parse(init.body)]); return new Response(JSON.stringify({ ok: true, result: { message_id: 5 } })); };
  try {
    await publishDue(); await remindManual();
    assert.equal(T(id).mode, 'manual'); assert.equal(T(id).status, 'due');
    assert.ok(!calls.some(([m]) => /sendVideo|sendDocument/.test(m)), 'файл ботом не отправляли');
    const texts = calls.filter(([m]) => m === 'sendMessage').map(([, b]) => b.text).join('\n');
    assert.match(texts, /heavy\.mp4 — 60 МБ/); assert.match(texts, /https:\/\/кабинет\.test\/media\?p=/); assert.match(texts, /подпись к премьере/);
    // лёгкий файл в Telegram — как раньше: публикация автоматом, файлом
    calls.length = 0; forms.length = 0;
    const lp = Number(run("insert into posts (title, kind, caption, media, approved_at) values ('лёгкий','video','подпись',?,?)", JSON.stringify([rel(clip)]), now()).lastInsertRowid);
    const light = Number(run("insert into targets (post_id, platform, format, planned_at, status) values (?, 'telegram', 'post', ?, 'scheduled')", lp, now()).lastInsertRowid);
    await publishDue();
    assert.equal(T(light).mode, 'auto'); assert.equal(T(light).status, 'published');
    assert.ok(calls.some(([m, b]) => m === 'sendVideo' && b === 'FILE'), 'лёгкий ушёл файлом');
    // без размеров кадра Telegram показывает ролик квадратом и сплющенным (1.12 премьера «Бойни» в канале)
    const fd = forms.find((x) => x.get('video'));
    assert.ok(+fd.get('width') > 0 && +fd.get('height') > 0 && +fd.get('duration') > 0, 'размеры и длительность переданы');
    // пакет из лёгкого и тяжёлого: лёгкий — файлом, тяжёлый — ссылкой, кнопка «✓ Выложил» — под последним сообщением
    calls.length = 0;
    const { sendPackage } = await import('./notify.js');
    await sendPackage({ where: 'VK', when: 'сейчас', title: 'альбом', files: [clip, heavy], targetId: light });
    assert.deepEqual(calls.map(([m]) => m), ['sendMessage', 'sendVideo', 'sendMessage']);
    assert.equal(calls.at(-1)[1].reply_markup.inline_keyboard[0][0].text, '✓ Выложил');
  } finally { globalThis.fetch = real; saveSetting('TG_BOT_TOKEN', ''); saveSetting('TG_CHAT_ID', ''); delete process.env.PUBLIC_URL; }
});

test('ролик, присланный боту ответом на пакет Telegram, уходит в канал по file_id; ответ не на тот пакет, чужой бот, повтор — не публикуют', async () => {
  const { forwardedVideo } = await import('./server.js');
  const { handleUpdate } = await import('./notify.js');
  const { saveSetting } = await import('./secrets.js');
  const { truncateSync, copyFileSync } = await import('node:fs');
  const heavy = path.join(process.env.AUTOPOST_DATA, 'media', 'heavy2.mp4');
  copyFileSync(clip, heavy); truncateSync(heavy, 60 * 1048576);
  saveAccount('telegram', { title: 'канал', secret: { token: '1:x', chat: '-100', username: 'oskolki' } });
  saveSetting('TG_BOT_TOKEN', '');
  run("update targets set status='cancelled' where platform='telegram' and mode='manual' and status='due'"); // ждущие из прошлых тестов
  const mk = (caption, msg) => {
    const pid = Number(run("insert into posts (title, kind, caption, media, approved_at) values ('премьера','video',?,?,?)", caption, JSON.stringify([rel(heavy)]), now()).lastInsertRowid);
    return Number(run("insert into targets (post_id, platform, format, planned_at, mode, status, tg_msgs) values (?, 'telegram', 'post', ?, 'manual', 'due', ?)", pid, now(), JSON.stringify([['777', msg]])).lastInsertRowid);
  };
  const id = mk('Глава первая', 42);
  const calls = [], real = globalThis.fetch;
  let failText = false;
  globalThis.fetch = async (url, init) => {
    const m = String(url).split('/').pop(), b = JSON.parse(init.body); calls.push([m, b]);
    if (failText && m === 'sendMessage') return new Response(JSON.stringify({ ok: false, description: 'Too Many Requests' }), { status: 429 });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 900 } }));
  };
  try {
    assert.match(await forwardedVideo({ chatId: '777', fileId: 'BIG', video: true, replyTo: null }), /Не понял/, 'без ответа на пакет — не выкладывает');
    assert.match(await forwardedVideo({ chatId: '777', fileId: 'BIG', video: true, replyTo: 41 }), /Не понял/, 'ответ на другое сообщение — не выкладывает');
    assert.equal(calls.length, 0);
    assert.match(await forwardedVideo({ chatId: '777', fileId: 'BIG', video: true, replyTo: 42 }), /Выложено в канал: https:\/\/t\.me\/oskolki\/900/);
    const [, b] = calls.find(([x]) => x === 'sendVideo');
    assert.equal(b.video, 'BIG'); assert.equal(b.caption, 'Глава первая'); assert.equal(b.chat_id, '-100');
    assert.equal(T(id).status, 'published'); assert.equal(T(id).url, 'https://t.me/oskolki/900');
    assert.match(await forwardedVideo({ chatId: '777', fileId: 'BIG', video: true, replyTo: 42 }), /Не понял/, 'повтор не публикует');
    assert.equal(calls.filter(([x]) => x === 'sendVideo').length, 1);
    // длинная подпись: ролик ушёл, подпись следом не дошла — пост «вышел», а не «ждёт» (иначе повтор задублирует ролик)
    const id2 = mk('я'.repeat(1500), 43); failText = true;
    assert.match(await forwardedVideo({ chatId: '777', fileId: 'BIG2', video: true, replyTo: 43 }), /Подпись отдельным сообщением не дошла/);
    assert.equal(T(id2).status, 'published');
    // уведомления от другого бота — file_id чужой, не выкладываем
    failText = false; const id3 = mk('третий', 44); saveSetting('TG_BOT_TOKEN', '2:y');
    assert.match(await forwardedVideo({ chatId: '777', fileId: 'X', video: true, replyTo: 44 }), /другого бота/);
    assert.equal(T(id3).status, 'due');
    // видео от неподключённого человека — подсказка, а не публикация
    const { onBotVideo } = await import('./notify.js'); onBotVideo(forwardedVideo);
    const before = calls.length;
    await handleUpdate({ message: { chat: { id: 555, type: 'private' }, video: { file_id: 'Z' }, reply_to_message: { message_id: 44 } } });
    assert.ok(calls.slice(before).every(([m]) => m === 'sendMessage'), 'чужому — только текст');
  } finally { globalThis.fetch = real; saveSetting('TG_BOT_TOKEN', ''); }
});

test('пакет не дошёл — бот пишет об этом с причиной; публичная папка чистится от файлов старше 30 дней', async () => {
  const { sendPackage } = await import('./notify.js');
  const { saveSetting } = await import('./secrets.js');
  const { cleanPublic } = await import('./pubmedia.js');
  const { writeFileSync, utimesSync, existsSync, mkdirSync } = await import('node:fs');
  saveSetting('TG_BOT_TOKEN', '1:x'); saveSetting('TG_CHAT_ID', '777');
  const calls = [], real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const m = String(url).split('/').pop();
    if (m === 'sendVideo') return new Response(JSON.stringify({ ok: false, description: 'Request Entity Too Large' }), { status: 413 });
    calls.push([m, init.body instanceof FormData ? 'FILE' : JSON.parse(init.body)]); return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
  };
  try {
    await sendPackage({ where: '🟦 VK · Пост', when: 'сейчас', title: 'премьера', files: [clip], caption: 'подпись' });
    assert.ok(calls.some(([m, b]) => m === 'sendMessage' && /Пакет «премьера».*не дошёл.*Too Large/.test(b.text)), 'сообщение о недошедшем пакете');
  } finally { globalThis.fetch = real; saveSetting('TG_BOT_TOKEN', ''); saveSetting('TG_CHAT_ID', ''); }
  const dir = path.join(process.env.AUTOPOST_DATA, 'public'); mkdirSync(dir, { recursive: true });
  saveSetting('MEDIA_PUBLIC_URL', 'https://x.test/m/'); saveSetting('MEDIA_SCP_TARGET', dir);
  const old = path.join(dir, 'a'.repeat(24) + '.mp4'), fresh = path.join(dir, 'b'.repeat(24) + '.mp4'), foreign = path.join(dir, 'index.html');
  for (const f of [old, fresh, foreign]) writeFileSync(f, 'x');
  const t = (Date.now() - 31 * 864e5) / 1000; utimesSync(old, t, t); utimesSync(foreign, t, t);
  assert.equal(cleanPublic(), 1);
  assert.ok(!existsSync(old)); assert.ok(existsSync(fresh)); assert.ok(existsSync(foreign), 'чужой файл в папке не трогаем');
  saveSetting('MEDIA_PUBLIC_URL', ''); saveSetting('MEDIA_SCP_TARGET', '');
});

test('кнопка «✓ Выложил»: пакет запоминает, где кнопка; отметка в кабинете меняет её в боте', async () => {
  const { sendPackage, packageDone } = await import('./notify.js');
  const { saveSetting } = await import('./secrets.js');
  saveSetting('TG_BOT_TOKEN', '1:x'); saveSetting('TG_CHAT_ID', '777');
  const pid = Number(run("insert into posts (title, kind, caption, media) values ('пакет','text','подпись','[]')").lastInsertRowid);
  const id = Number(run("insert into targets (post_id, platform, format, planned_at, mode) values (?, 'vk', 'post', ?, 'manual')", pid, now()).lastInsertRowid);
  const calls = [], real = globalThis.fetch;
  let n = 100;
  globalThis.fetch = async (url, init) => { calls.push([String(url).split('/').pop(), JSON.parse(init.body)]); return new Response(JSON.stringify({ ok: true, result: { message_id: ++n } })); };
  try {
    await sendPackage({ where: '🟦 VK · Пост', when: '20.11', title: 'пакет', caption: 'подпись', comment: 'коммент', targetId: id });
    const last = n;
    assert.deepEqual(JSON.parse(get('select tg_msgs from targets where id=?', id).tg_msgs), [['777', last]], 'кнопка — под последним сообщением');
    await packageDone(id);
    const [method, body] = calls.at(-1);
    assert.equal(method, 'editMessageReplyMarkup'); assert.equal(body.message_id, last); assert.equal(body.reply_markup.inline_keyboard[0][0].text, '✓ Выложено');
  } finally { globalThis.fetch = real; saveSetting('TG_BOT_TOKEN', ''); saveSetting('TG_CHAT_ID', ''); }
});

test('сервер загружается с нуля, в отдельном процессе (1.12 упал на круговой загрузке модулей)', async () => {
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, ['--input-type=module', '-e', "await import('./server.js')"],
    { cwd: import.meta.dirname, env: { ...process.env, AUTOPOST_DRY: '1' }, stdio: 'pipe' });
});

test('Ворожея: опрос YouTube укладывается в суточную квоту при любом числе роликов', async () => {
  const { ytEverySec } = await import('./oracle.js');
  assert.equal(ytEverySec(1), 30, 'один ролик — как раньше, раз в 30 с');
  for (const n of [1, 5, 10, 30]) assert.ok(n * 86400 / ytEverySec(n) <= 5000, `${n} роликов — не больше 5 000 единиц в сутки`);
});

test('Instagram: ролик, выложенный руками без ссылки, Глашатай находит сам и собирает цифры', async () => {
  const { collectStats } = await import('./publish.js');
  saveAccount('instagram', { title: 'ig', secret: { token: 't', user: '42', host: 'fb' } });
  const pid = Number(run("insert into posts (title, kind, caption, media, approved_at) values ('премьера','video','п',?,?)", JSON.stringify([rel(clip)]), now()).lastInsertRowid);
  const plan = '2026-12-01T16:25:00.000Z';
  const id = Number(run("insert into targets (post_id, platform, format, planned_at, mode, status, published_at) values (?, 'instagram', 'reels', ?, 'manual', 'published', '2026-12-01T16:36:00.000Z')", pid, plan).lastInsertRowid);
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    const body = /\/42\/media\?/.test(u) ? { data: [
      { id: 'OLD', timestamp: '2026-11-30T16:01:00+0000', media_product_type: 'REELS', permalink: 'https://instagram.com/reel/old/' },
      { id: 'POST', timestamp: '2026-12-01T16:31:00+0000', media_product_type: 'FEED', permalink: 'https://instagram.com/p/x/' },
      { id: 'NEW', timestamp: '2026-12-01T16:30:00+0000', media_product_type: 'REELS', permalink: 'https://instagram.com/reel/new/' }] }
      : /\/NEW\/insights/.test(u) ? { data: [{ name: 'views', values: [{ value: 120 }] }, { name: 'likes', values: [{ value: 9 }] }] } : { data: [] };
    return new Response(JSON.stringify(body));
  };
  try { await collectStats({ force: true }); } finally { globalThis.fetch = real; }
  assert.equal(T(id).remote_id, 'NEW', 'взят свой ролик рядом со временем, не пост и не вчерашний');
  assert.equal(T(id).url, 'https://instagram.com/reel/new/');
  assert.equal(JSON.parse(T(id).stats).views, 120);
});

test('VK ID: вход просит права на статистику и всегда показывает окно разрешений (иначе остаются старые права)', async () => {
  const { oauth } = await import('./platforms/vkid.js');
  const u = new URL(oauth.start('https://кабинет.test/oauth/vkid/callback'));
  assert.equal(u.searchParams.get('prompt'), 'consent');
  assert.deepEqual(u.searchParams.get('scope').split(' ').sort(), ['groups', 'photos', 'stats', 'video', 'wall']);
});

test('VK: пост с картинкой — ключом администратора (VK ID с правом photos); без права — предупреждение до очереди; 🗑 удаляет пост в VK', async () => {
  const { saveAccount } = await import('./secrets.js');
  const { PLATFORMS } = await import('./platforms/index.js');
  const { problems } = await import('./publish.js');
  const { writeFileSync } = await import('node:fs');
  const img = path.join(process.env.AUTOPOST_DATA, 'media', 'vkpost.jpg'); writeFileSync(img, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  saveAccount('vk', { title: 'тест', secret: { token: 'community', gid: '7' } });
  saveAccount('vkid', { title: 'админ', secret: { access: 'admin', until: Date.now() + 3600e3, scope: 'wall stats groups video vkid.personal_info' } });
  const pid = Number(run("insert into posts (title, kind, caption, media, approved_at) values ('глава','image','Глава вторая',?,?)", JSON.stringify([rel(img)]), now()).lastInsertRowid);
  const id = Number(run("insert into targets (post_id, platform, format, planned_at, mode, status) values (?, 'vk', 'post', ?, 'auto', 'scheduled')", pid, now()).lastInsertRowid);
  assert.ok((await problems(T(id))).some((p) => /VK ID с правом на фото/.test(p)), 'без права photos — предупреждение');
  saveAccount('vkid', { title: 'админ', secret: { access: 'admin', until: Date.now() + 3600e3, scope: 'wall photos stats groups video' } });
  assert.ok(!(await problems(T(id))).some((p) => /VK ID/.test(p)), 'с правом photos — можно в очередь');
  const real = globalThis.fetch, seen = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url), m = u.split('/').pop();
    if (u.startsWith('https://upload.test')) return new Response(JSON.stringify({ photo: '[]', server: 1, hash: 'h' }));
    const p = new URLSearchParams(init.body); seen.push([m, p.get('access_token'), Object.fromEntries(p)]);
    const R = { 'photos.getWallUploadServer': { upload_url: 'https://upload.test/x' }, 'photos.saveWallPhoto': [{ owner_id: -7, id: 70 }], 'wall.post': { post_id: 99 }, 'wall.delete': 1 }[m];
    return new Response(JSON.stringify({ response: R }));
  };
  try {
    const r = await PLATFORMS.vk.publish({ account: { secret: { token: 'community', gid: '7' } }, format: 'post', files: [img], caption: 'Глава вторая', progress: () => {} });
    assert.equal(r.url, 'https://vk.com/wall-7_99');
    const post = seen.find(([m]) => m === 'wall.post');
    assert.equal(post[1], 'admin', 'пост — ключом администратора'); assert.equal(post[2].attachments, 'photo-7_70'); assert.equal(post[2].from_group, '1');
    assert.equal(seen.find(([m]) => m === 'photos.getWallUploadServer')[1], 'admin');
    seen.length = 0;
    await PLATFORMS.vk.remove({ target: { remote_id: '99', url: r.url }, account: { secret: { gid: '7' } } });
    assert.deepEqual(seen.map(([m, t, p]) => [m, t, p.owner_id, p.post_id]), [['wall.delete', 'admin', '-7', '99']]);
    // ключ VK ID не обновился — пост точно не уходил: «не вышел» (повторится), а не «неясно, вышло ли»
    saveAccount('vkid', { title: 'админ', secret: { access: 'old', until: Date.now() - 1000, refresh: 'r', device: 'd', scope: 'wall photos' } });
    globalThis.fetch = async () => new Response(JSON.stringify({}));
    const err = await PLATFORMS.vk.publish({ account: { secret: { token: 'community', gid: '7' } }, format: 'post', files: [img], caption: 'x', progress: () => {} }).catch((e) => e);
    assert.ok(err.notSent, 'сбой ключа — notSent'); assert.match(err.message, /VK ID/);
  } finally { globalThis.fetch = real; }
});

test('VK Студия: снимки складываются — последний снимок в кабинете, слушатели по дням из всех снимков; не снимок — ошибка', async () => {
  const { saveStudio, analyticsState } = await import('./analytics.js');
  const snap = (at, days, tdays) => ({ at, artist: { listeners30: 1 }, days, sources: [], countries: [], cities: [], fans: [], audience: null, related: [], tracks: [{ id: 5, title: 'Т', days: tdays, sources: [] }] });
  saveStudio(snap('2026-12-01T00:00:00Z', { '2026-11-25': 10, '2026-11-26': 11 }, { '2026-11-26': 1 }));
  saveStudio(snap('2026-12-05T00:00:00Z', { '2026-11-26': 12, '2026-12-04': 20 }, { '2026-12-04': 2 }));
  const s = analyticsState().studio;
  assert.equal(s.at, '2026-12-05T00:00:00Z');
  assert.deepEqual(s.days, [{ day: '2026-11-25', count: 10 }, { day: '2026-11-26', count: 12 }, { day: '2026-12-04', count: 20 }]);
  assert.deepEqual(s.tracks[0].days.map((d) => d.count), [1, 2]);
  assert.throws(() => saveStudio({ at: 'x' }), /снимок/);
});

test('Instagram: пробный Reels (отрывки) — Instagram получает trial_params и ролик не идёт в сетку профиля', async () => {
  const { saveSetting } = await import('./secrets.js');
  saveSetting('MEDIA_PUBLIC_URL', 'https://pub.test/m/'); saveSetting('MEDIA_SCP_TARGET', path.join(process.env.AUTOPOST_DATA, 'pub'));
  const sent = []; const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (init.method === 'HEAD') return new Response('', { status: 200 });
    if (init.method === 'POST' && /\/42\/media$/.test(u)) { sent.push(Object.fromEntries(new URLSearchParams(String(init.body)))); return new Response(JSON.stringify({ id: 'C1' })); }
    if (/media_publish/.test(u)) return new Response(JSON.stringify({ id: 'M1' }));
    if (/\/C1\?/.test(u)) return new Response(JSON.stringify({ status_code: 'FINISHED' }));
    return new Response(JSON.stringify({ permalink: 'https://instagram.com/reel/m1/' }));
  };
  try {
    for (const format of ['trial', 'reels']) await PLATFORMS.instagram.publish({ account: { secret: { token: 't', user: '42', host: 'ig' } }, format, files: [clip], caption: 'отрывок', progress: () => {} });
  } finally { globalThis.fetch = real; }
  assert.deepEqual(JSON.parse(sent[0].trial_params), { graduation_strategy: 'SS_PERFORMANCE' });
  assert.equal(sent[0].share_to_feed, 'false', 'пробный — не в сетку профиля');
  assert.equal(sent[1].trial_params, undefined, 'обычный Reels — без пробного режима');
  assert.equal(sent[1].share_to_feed, 'true');
});

test('план: весь — во вкладку «План», в очередь черновиком — только пункты с файлом', async () => {
  const { writeFileSync } = await import('node:fs');
  const f = path.join(process.env.AUTOPOST_DATA, 'test-plan.js');
  writeFileSync(f, `export const RELEASE = 'тест-план';
export const PLAN = [
  { at: '2030-01-01T19:00', title: 'Готовый', media: [${JSON.stringify(rel(clip))}], caption: 'а', to: { 'youtube/short': { title: 'т' }, 'vk/clip': {} } },
  { at: '2030-01-02T19:00', title: 'Без файла', media: [], need: 'ролик', caption: 'б', to: { 'youtube/video': { title: 'т' } } },
];`);
  execFileSync(process.execPath, ['plan.js', f], { cwd: import.meta.dirname, env: { ...process.env, AUTOPOST_DRY: '1' }, stdio: 'pipe' });
  const plan = (await import('./db.js')).all("select * from plan where release='тест-план' order by at");
  assert.deepEqual(plan.map((p) => [p.title, p.need]), [['Готовый', null], ['Без файла', 'ролик']]);
  assert.deepEqual(JSON.parse(plan[0].places).map((p) => [p.pf, p.manual]), [['youtube/short', false], ['vk/clip', true]]);
  const drafts = (await import('./db.js')).all("select p.title, t.platform, t.status from posts p join targets t on t.post_id=p.id where p.release='тест-план'");
  assert.deepEqual(drafts.map((d) => d.title), ['Готовый', 'Готовый'], 'без файла — в очередь не попадает');
});
