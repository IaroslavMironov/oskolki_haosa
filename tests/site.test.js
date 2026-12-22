/*
 * Тест, который кликает: настоящий Chrome открывает сайт-кодекс и проходит главный путь посетителя —
 * сломать печать → герои и песни на месте → вытянуть карту у Ворожеи → кнопки «слушать» ведут в VK Музыку и Яндекс.
 * Внешние запросы (шрифты, Метрика) отрезаны — тест не зависит от сети. Нет Chrome — пропускаем.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find((p) => p && existsSync(p));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };

// Сайт — статика, как у nginx на сервере.
const server = createServer(async (req, res) => {
  const f = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname.replace(/\/$/, '/index.html')));
  if (!f.startsWith(ROOT)) return res.writeHead(403).end();
  try { res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(await readFile(f)); }
  catch { res.writeHead(404).end(); }
}).listen(0);
const BASE = `http://localhost:${server.address().port}`;
const browser = CHROME ? await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] }) : null;
after(async () => { await browser?.close(); server.close(); });

test('сайт: печать → герои, песни → карта Ворожеи → «слушать»', { skip: !CHROME && 'нет Chrome' }, async () => {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setRequestInterception(true);
  page.on('request', (r) => (r.url().startsWith(BASE) || r.url().startsWith('data:') ? r.continue() : r.abort()));

  await page.goto(BASE, { waitUntil: 'load' });
  await page.click('#splash-seal');
  await page.waitForSelector('body.entered', { timeout: 10000 });

  assert.ok(await page.$$eval('#cards > *', (x) => x.length) >= 5, 'карточки героев на месте');
  assert.ok(await page.$$eval('#song-list li', (x) => x.length) >= 5, 'песни на месте');

  await page.$eval('#oracle', (el) => el.scrollIntoView());
  await page.waitForFunction(() => document.querySelector('#ocards').classList.contains('in')); // карты «проявились»
  await new Promise((r) => setTimeout(r, 1200)); // и долетели на место
  await page.click('#ocards .ocard');
  await page.waitForFunction(() => document.querySelector('#oracle-reading')?.textContent.trim().length > 10, { timeout: 5000 });

  // галерея: фильтр по героине → её кадры → просмотр листается и ведёт к песне
  await page.$eval('#gallery', (el) => el.scrollIntoView());
  const total = await page.$$eval('#art-grid .art', (x) => x.length);
  await page.$$eval('#gal-filters button', (b) => b.find((x) => x.dataset.g === 'Мири').click());
  const shown = await page.$$eval('#art-grid .art', (x) => x.filter((e) => e.offsetParent).map((e) => e.dataset.tags));
  assert.ok(shown.length >= 3 && shown.length < total && shown.every((t) => t.split('|').includes('Мири')), 'фильтр «Мири» — только её кадры');
  await page.$eval('#art-grid .art:not([hidden])', (b) => b.click());
  await page.waitForSelector('#lightbox:not([hidden])');
  assert.equal(await page.$eval('.lb-n', (e) => e.textContent), `1 / ${shown.length}`, 'листаем кадры героя');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.$eval('.lb-n', (e) => e.textContent), `2 / ${shown.length}`);
  assert.ok(await page.$('#lb-cap .chip[data-open^="songs|"]'), 'кадр ведёт к песне');
  await page.keyboard.press('Escape');
  assert.ok(await page.$eval('#lightbox', (e) => e.hidden), 'просмотр закрылся');
  // открыли другой (ещё не загруженный) кадр — прошлый не мелькает: пока новый грузится, картинки не видно
  const flash = await page.evaluate(() => {
    [...document.querySelectorAll('#art-grid .art')].filter((e) => e.offsetParent)[3].click();
    const img = document.querySelector('#lightbox img');
    return !img.complete && getComputedStyle(img).visibility !== 'hidden';
  });
  assert.equal(flash, false, 'при открытии не видно прошлой картинки');
  await page.waitForFunction(() => { const i = document.querySelector('#lightbox img'); return i.complete && getComputedStyle(i).visibility === 'visible'; }, { timeout: 5000 });
  await page.keyboard.press('Escape');

  const hrefs = await page.$$eval('#finale-links a', (a) => a.map((x) => x.href));
  assert.ok(hrefs.some((h) => /vk\.(com|ru)/.test(h)), 'есть ссылка на VK');
  assert.ok(hrefs.some((h) => /music\.yandex/.test(h)), 'есть ссылка на Яндекс Музыку');
  assert.deepEqual(errors, [], 'без ошибок в браузере');
});

// Выход песни: до даты — плашка с отсчётом и закрытая карточка, песни нигде нет; после — всё открылось само, «Новое» только у неё
test('сайт: релиз «Тик так» открывается сам в назначенную минуту', { skip: !CHROME && 'нет Chrome' }, async () => {
  const at = async (iso) => {
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.evaluateOnNewDocument((t) => { const d = t - Date.now(), now = Date.now.bind(Date); Date.now = () => now() + d; }, Date.parse(iso));
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#finale-links')?.children.length); // скрипт дошёл до конца
    const r = await page.evaluate(() => ({
      soon: document.querySelector('.soon')?.textContent.replace(/\s+/g, ' ') || '',
      fresh: [...document.querySelectorAll('.card.is-new, .song.is-new')].map((e) => e.dataset.open),
      songs: [...document.querySelectorAll('.song-title')].map((e) => e.textContent),
      pins: [...document.querySelectorAll('.map-pin')].map((e) => e.getAttribute('aria-label')),
      hut: !!document.querySelector('.map-hut .hut-hand'),
      art: [...document.querySelectorAll('.art')].filter((e) => /chasov|tiktak/.test(e.dataset.full)).length,
    }));
    // нажали на туман: до выхода — только строка, без карточки; после — панель избы
    assert.equal(await page.$eval('.map-pin.tale', (e) => getComputedStyle(e).pointerEvents), 'auto');
    await page.$eval('.map-pin.tale', (e) => e.click());
    r.told = await page.evaluate(() => ({ text: document.querySelector('.told .pin-sealed')?.textContent || '', panel: document.querySelector('#map-panel.on h3')?.textContent || '' }));
    assert.deepEqual(errors, []); await page.close();
    return r;
  };
  const [before, after_] = await Promise.all([at('2026-12-24T23:59:00+03:00'), at('2026-12-25T00:00:01+03:00')]);
  assert.match(before.soon, /25 декабря.*Тик так.*00:0[01]:\d\d/);
  assert.ok(!before.songs.includes('Тик так') && !before.hut && !before.art && !before.fresh.length, 'до выхода — ничего лишнего');
  assert.ok(before.pins.includes('Огонёк за туманом'));
  assert.deepEqual(before.told, { text: 'Туман рассеется 25 декабря', panel: 'Замок Элронда' }, 'строка есть, панель не сменилась (на узком экране там замок)');
  assert.deepEqual(after_.told, { text: '', panel: 'Изба Часовщицы' });
  assert.equal(after_.soon, '', 'отсчёт исчез');
  assert.deepEqual(after_.fresh.sort(), ['characters|Часовщица', 'songs|Тик так'], '«Новое» — только у нового');
  assert.ok(after_.pins.includes('Изба Часовщицы') && after_.hut && after_.art === 3);
});
