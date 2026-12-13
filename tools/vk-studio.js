#!/usr/bin/env node
/*
 * Цифры VK Студии (кабинет артиста VK Музыки) → Глашатай. У Студии нет открытого API, поэтому так:
 * Chrome для Grok (docs/контент/ролики/инструменты/grok.sh, порт 9333) с выполненным входом во ВКонтакте открывает
 * страницы Студии в фоне, а мы читаем ответы, которые получает сама страница. Ключи сессии не трогаем.
 *
 *   node tools/vk-studio.js > снимок.json                 — собрать снимок
 *   ssh <хост> '… node studio-import.js' < снимок.json    — отдать Глашатаю (команда — в CLAUDE.local.md)
 *
 * Окно не выводим вперёд: фокус и ширину страницы подменяем через CDP.
 *
 * На сервере (11.12: вход живёт там, ноутбук не нужен) — свой Chrome без окна: VK_CHROME — путь к chrome-headless-shell,
 * VK_PROFILE — папка профиля со входом. Вход — один раз: VK_LOGIN_SHOT=<файл.png> — снимок экрана входа, ждём, пока отсканируют (и код в <файл>.code).
 * Сбор раз в сутки — служба glashatai-studio (deploy/), снимок сразу в базу Глашатая.
 */
import puppeteer from 'puppeteer-core';

const ARTIST = '140998448072937514'; // «Осколки хаоса» в VK Музыке
const BASE = `https://vk.ru/studio#/artist/${ARTIST}`;
const day = (ts) => new Date(ts * 1000 + 3 * 3600e3).toISOString().slice(0, 10); // точки Студии — полночь по Москве
const days = (pts = []) => Object.fromEntries(pts.map((p) => [day(p.timestamp), p.value]));
const top = (b) => (b?.items || []).map((x) => ({ name: x.title, n: x.listens }));
const sources = (b) => (b?.segments || []).filter((s) => s.percent > 0).map((s) => ({ name: s.label, percent: s.percent }));
const byName = (pts = []) => { const o = {}; for (const p of pts) (o[p.name] ||= {})[day(p.timestamp)] = p.value; return o; };

const SERVER = !!process.env.VK_CHROME;
const browser = SERVER
  ? await puppeteer.launch({ executablePath: process.env.VK_CHROME, userDataDir: process.env.VK_PROFILE, headless: true, defaultViewport: { width: 1512, height: 950 },
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--lang=ru-RU'] }) // песочнице Chrome нужны пространства имён, на Ubuntu 24.04 они закрыты; открываем только VK
  : await puppeteer.connect({ browserURL: 'http://127.0.0.1:9333', defaultViewport: null });
const page = (await browser.pages()).find((p) => /vk\.(com|ru)/.test(p.url())) || await browser.newPage();
// сборка для серверов представляется «HeadlessChrome» — ВКонтакте видит обычный Chrome
if (SERVER) await page.setUserAgent((await browser.userAgent()).replace('HeadlessChrome', 'Chrome'));
const cdp = await page.createCDPSession();
await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1512, height: 950, deviceScaleFactor: 0, mobile: false });

let got = {}; // блок Студии → data, для текущей страницы
page.on('response', async (r) => {
  if (!/web\.api\.vk\.ru\/method\/(batch\.call|studio\.getData)/.test(r.url())) return;
  try {
    const j = await r.json();
    for (const resp of j.responses ? j.responses.map((x) => x.body?.response) : [j.response])
      for (const [k, v] of Object.entries(resp || {})) if (v?.data) got[k] = v.data;
  } catch { /* не JSON — не наше */ }
});
// need — блок, без которого страница не считается собранной (11.12: «Бойня» на сервере пришла пустой — ждём и перезагружаем)
async function open(hash, need) {
  for (let i = 0; i < 3; i++) {
    got = {};
    if (!i) await page.goto(`${BASE}${hash}`);
    await page.reload({ waitUntil: 'networkidle2' }); // смена только #… не перезагружает данные
    for (let w = 0; w < 10 && !(need ? got[need] : Object.keys(got).length); w++) await new Promise((ok) => setTimeout(ok, 1000));
    if (!need || got[need] || /\/login|\?u=2/.test(page.url())) break;
  }
  if (/\/login|\?u=2/.test(page.url())) throw new Error(SERVER ? 'ВКонтакте просит войти заново — нужен вход на сервере (QR)' : 'ВКонтакте просит войти заново — войдите в окне Chrome для Grok');
  return got;
}

// Вход на сервере: снимок экрана каждые 5 с, ждём до 10 минут, пока откроется сама Студия. После QR ВКонтакте может
// спросить код подтверждения — человек пишет его, кладём в <снимок>.code, вписываем в поле и жмём Enter (11.12)
if (process.env.VK_LOGIN_SHOT) {
  const shot = process.env.VK_LOGIN_SHOT, codeFile = `${shot}.code`, { existsSync, readFileSync, rmSync } = await import('node:fs');
  // вошли — ВКонтакте открывает ленту или Студию (по адресу «не вход» нельзя: шаг кода тоже «не вход», 11.12)
  const inVk = () => /^https:\/\/vk\.(ru|com)\/(feed|studio)/.test(page.url()); // 11.12: после кода — лента
  await page.goto(`${BASE}/main/overview`, { waitUntil: 'networkidle2' });
  for (let i = 0; i < 120 && !inVk(); i++) {
    await page.screenshot({ path: shot }).catch(() => {}); // страница может смениться прямо во время снимка
    if (existsSync(codeFile)) {
      const code = readFileSync(codeFile, 'utf8').trim(); rmSync(codeFile);
      const input = await page.$('input:not([type=hidden]):not([disabled])');
      if (input) { await input.click(); await page.keyboard.type(code, { delay: 120 }); await page.keyboard.press('Enter'); console.error('код вписан'); }
      else console.error('поля для кода нет');
    }
    await new Promise((ok) => setTimeout(ok, 5000));
  }
  const ok = inVk();
  console.error(ok ? 'вход выполнен' : 'вход не выполнен за 10 минут');
  await browser.close(); process.exit(ok ? 0 : 1);
}

const ov = await open('/main/overview', 'artist_window_summary');
const au = await open('/audience');
const list = await open('/music/tracks', 'music_tracks');
if (!ov.artist_window_summary || !list.music_tracks) throw new Error('Студия не отдала цифры — проверьте вход в окне Chrome');
const s = ov.artist_window_summary;
const tracks = [];
for (const t of list.music_tracks.items) {
  const d = await open(`/music/tracks/${t.id}`, 'track_summary');
  if (!d.track_summary) console.error(`трек «${t.title}»: Студия не отдала цифры`);
  const ts = d.track_summary || {};
  tracks.push({
    id: t.id, title: t.title, release: t.releaseDate,
    listeners7: t.listeners?.count ?? null, listeners7Delta: t.listeners?.delta ?? null, // delta — % к прошлым 7 дням
    adds7: t.added?.count ?? null,
    month: ts.listeningTotal?.count ?? null, monthDelta: ts.listeningTotal?.delta ?? null, // прошлый полный месяц и разница с позапрошлым
    inAudios: ts.inAudios?.count ?? null, shared: ts.shared?.count ?? null,
    days: days(d.listeners?.points), sources: sources(d.listening_sources),
    activity: byName(d.linear_activity?.points),
  });
}
const segs = au.overview || {};
console.log(JSON.stringify({
  at: new Date().toISOString(),
  artist: { listeners30: s.listeningTotal?.count, adds30: s.inAudios?.count, shared30: s.shared?.count, now: s.listeningNow?.count,
    listeners7: ov.listeners?.overall?.count ?? null, cardVisitors7: ov.card_visitors?.overall?.count ?? null },
  days: days(ov.listeners?.points),
  sources: sources(ov.listening_sources),
  countries: top(ov.top_countries), cities: top(au.top_cities || ov.top_cities),
  fans: Object.values(segs).filter((x) => x?.name && x.count != null).map((x) => ({ name: x.name, count: x.count, note: x.title })),
  audience: au.audience ? { labels: au.audience.labels, ...Object.fromEntries(au.audience.datasets.map((x) => [x.name, x.data])) } : null,
  related: (au.related_artists?.items || []).map((x) => x.name),
  activity: byName(au.linear_activity?.points),
  tracks,
}, null, 1));
await (SERVER ? browser.close() : browser.disconnect());
