// node img.cjs "/abs/ref1.jpg,/abs/ref2.jpg" "<prompt>" <out.jpg> "<Тег>"
// Новый интерфейс Grok (25.11): файлы → «Изображение» → 9:16 → запрос → ждём → тег → скачать. Без Escape (он закрывает пост).
const puppeteer = require('/Users/vladislavzherebtsov/Cursor Проекты/Осколки Хаоса/node_modules/puppeteer-core');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms + Math.random() * 600));
const [refs, prompt, out, tag] = process.argv.slice(2);
const AR = process.env.ASPECT || '9:16'; // соотношение сторон (ASPECT=3:4 — фото для Яндекс Музыки)
const COUNT = process.env.COUNT || '2'; // картинок за запрос (Владислав 10.12: не больше 2)
(async () => {
  const b = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9333', defaultViewport: null });
  const page = (await b.pages()).find((p) => p.url().includes('grok.com'));
  // Окно не выводим вперёд (Владислав 1.12: перекидывало с его окна): страница считает себя в фокусе,
  // узкое окно → не трогаем окно, а подменяем ширину страницы (иначе мобильная раскладка Grok)
  { const cdp = await page.createCDPSession(); await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    if (await page.evaluate(() => innerWidth) < 1400) await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1512, height: 950, deviceScaleFactor: 0, mobile: false }); }
  const click = async (fn, arg, what) => {
    const h = await page.evaluateHandle(fn, arg); const el = h.asElement();
    if (!el) throw new Error('не найдено: ' + what);
    const r = await el.boundingBox(); await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await sleep(300); await paint();
  };
  const label = (l) => click((l) => document.querySelector(`button[aria-label="${l}"]`), l, l);
  const item = (t) => click((t) => [...document.querySelectorAll('[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox]')].find((e) => e.innerText.trim().startsWith(t)), t, t);
  // окно в фоне не перерисовывается — снимок экрана заставляет отрисовать кадр
  const paint = () => page.screenshot({ type: 'jpeg', quality: 10 }).catch(() => {});
  const until = async (fn, arg, n = 15) => { for (let i = 0; i < n; i++) { await paint(); if (await page.evaluate(fn, arg)) return true; await sleep(1000); } return false; };

  if (prompt !== '-') {
  await page.goto('https://grok.com/imagine', { waitUntil: 'domcontentloaded' });
  if (!await until(() => !!document.querySelector('button[aria-label="Изображение"]'))) throw new Error('страница не загрузилась');
  await sleep(1500);
  for (const f of refs.split(',').filter(Boolean)) { await (await page.$('input[type=file]')).uploadFile(f); await sleep(5000); }
  // после файлов Grok включает «Видео»
  await page.evaluate(() => document.querySelector('button[aria-label="Изображение"]').click());
  if (!await until(() => document.querySelector('button[aria-label="Изображение"]').getAttribute('aria-pressed') === 'true', null, 8)) throw new Error('режим Изображение не включился');
  await sleep(1000);
  for (let i = 0; i < 4 && !await page.evaluate((ar) => document.querySelector('button[aria-label="Соотношение сторон"]').innerText.includes(ar), AR); i++) {
    await label('Соотношение сторон');
    if (await until((ar) => [...document.querySelectorAll('[role=menuitemradio]')].some((e) => e.innerText.startsWith(ar)), AR, 4)) { await item(AR); }
    await sleep(1200);
  }
  if (!await page.evaluate((ar) => document.querySelector('button[aria-label="Соотношение сторон"]').innerText.includes(ar), AR)) throw new Error(`${AR} не выбрался`);
  // картинок за запрос — 2, а не 4 (Владислав 10.12: ×4 съедает лимит Grok)
  const cnt = () => page.evaluate(() => document.querySelector('button[aria-label="Количество изображений"]')?.innerText.replace(/\s/g, ''));
  // с опорной картинкой кнопки нет — Grok сам решает, сколько вариантов (12.12)
  for (let i = 0; i < 4 && await cnt() && await cnt() !== `×${COUNT}`; i++) {
    await label('Количество изображений');
    if (await until((n) => [...document.querySelectorAll('[role=menuitemradio],[role=menuitem],[role=option]')].some((e) => e.innerText.replace(/\s/g, '') === `×${n}`), COUNT, 4)) {
      await click((n) => [...document.querySelectorAll('[role=menuitemradio],[role=menuitem],[role=option]')].find((e) => e.innerText.replace(/\s/g, '') === `×${n}`), COUNT, `×${COUNT}`);
    }
    await sleep(1200);
  }
  if (await cnt() && await cnt() !== `×${COUNT}`) throw new Error(`количество ×${COUNT} не выбралось (сейчас ${await cnt()})`);
  await click(() => document.querySelector('[contenteditable=true]'), null, 'поле'); await sleep(500);
  await page.keyboard.sendCharacter(prompt); await sleep(1200);
  if (await page.evaluate(() => document.querySelector('[contenteditable=true]').innerText.length) < 20) throw new Error('запрос не вписался');
  // «Качество», а не «Скорость»: в «Скорости» Grok отдаёт 720 точек вместо 1008 (5.12)
  await page.evaluate(() => { const q = [...document.querySelectorAll('button')].find((x) => /^Качество/.test(x.innerText.trim())); if (q && q.getAttribute('aria-pressed') !== 'true') q.click(); });
  await sleep(600);
  // Без опорной картинки Grok (с 5.12) не открывает результат, а кладёт его первым в полоску истории внизу слева
  const thumbs = () => [...document.querySelectorAll('img')].filter((x) => /generated|imagine-public|assets\.grok/.test(x.src) && x.getBoundingClientRect().width < 80 && x.getBoundingClientRect().width > 0).map((x) => x.src);
  const before = await page.evaluate(`(${thumbs})()[0] || ''`);
  await label('Отправить');
  console.log('отправлено');
  const opened = () => /\/post\//.test(location.href) && [...document.querySelectorAll('img')].some((x) => (/generated|imagine-public/.test(x.src) || x.src.startsWith("data:image/jpeg")) && x.getBoundingClientRect().width > 300);
  let ok = false;
  for (let i = 0; i < 360 && !ok; i++) {
    await paint(); await sleep(1000);
    if (await page.evaluate(opened)) { ok = true; break; }
    // сетка вариантов (×4) прямо на странице запроса: картинки data: без ссылки — открываем первую кликом мыши
    const tile = await page.evaluate(() => { const im = [...document.querySelectorAll('img')].find((x) => x.src.startsWith('data:image') && x.getBoundingClientRect().width > 200 && x.naturalWidth > 500); if (!im) return null; const q = im.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 3 }; });
    if (tile && !/\/post\//.test(page.url())) {
      await sleep(2500);
      await page.mouse.click(tile.x, tile.y);
      ok = await until(opened, null, 20);
      if (ok) break;
    }
    const first = await page.evaluate(`(${thumbs})()[0] || ''`);
    if (first && first !== before) {
      await sleep(1500);
      await page.evaluate((src) => { const im = [...document.querySelectorAll('img')].find((x) => x.src === src); if (im) (im.closest('a,button') || im).click(); }, first);
      ok = await until(opened, null, 20);
    }
  }
  if (!ok) throw new Error('картинка не дождалась');
  }
  await sleep(3000);
  const url = page.url();
  // тег — кликами по самим элементам (клик по координатам попадал в соседний «Новый тег», 5.12); уже стоящий тег не трогаем — повторный клик его снимает
  if (tag) {
    const menu = async () => {
      await page.evaluate(() => document.querySelector('button[aria-label="Больше опций"]')?.click()); await sleep(1000); await paint();
      await page.evaluate(() => [...document.querySelectorAll('[role=menuitem]')].find((e) => e.innerText.includes('Добавить в тег'))?.click()); await sleep(1200); await paint();
      return page.evaluate((t) => { const e = [...document.querySelectorAll('[role=menu] [role=menuitem]')].find((x) => x.innerText.trim() === t); return e ? (e.querySelector('svg') ? 'есть' : 'нет') : 'нет пункта'; }, tag);
    };
    const fresh = async () => { await page.goto(url, { waitUntil: 'domcontentloaded' }); await until(() => !!document.querySelector('button[aria-label="Больше опций"]'), null, 15); await sleep(1500); };
    let st = await menu();
    for (let i = 0; i < 2 && st === 'нет пункта'; i++) { await fresh(); st = await menu(); }
    // в редакторе-холсте (так Grok открывает варианты с 5.12) меню тегов нет — тег ставит retag по списку сохранённого
    if (st === 'нет пункта') { console.log(`тег «${tag}» не поставлен (нет меню) — ${url}`); }
    else
    if (st === 'нет') {
      await page.evaluate((t) => [...document.querySelectorAll('[role=menu] [role=menuitem]')].find((x) => x.innerText.trim() === t).click(), tag); await sleep(1500);
      await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((x) => x.innerText.trim() === 'Отмена')?.click()); // «Новый тег» не создаём
      await fresh();
      if (await menu() !== 'есть') throw new Error(`тег «${tag}» не встал — картинка ${url}`);
    }
    await fresh();
  }
  // скачать: картинка по ссылке (с куками) или встроенная в страницу (data:, с 5.12)
  const big = (x) => (/generated|imagine-public/.test(x.src) || x.src.startsWith("data:image/jpeg")) && x.getBoundingClientRect().width > 300;
  await until(`[...document.querySelectorAll('img')].some(${big})`, null, 30);
  const src = await page.evaluate(`[...document.querySelectorAll('img')].filter(${big}).sort((a, c) => c.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]?.src || ''`);
  if (!src) throw new Error('картинка на странице не найдена — ' + page.url());
  if (src.startsWith('data:')) fs.writeFileSync(out, Buffer.from(src.split(',')[1], 'base64'));
  else {
    // кнопкой Grok «Скачать» в папку: из node запрос к imagine-public падал «fetch failed», fetch из страницы режет
    // чужой домен (10.12)
    const dir = fs.mkdtempSync(require('os').tmpdir() + '/grok-');
    const s = await b.target().createCDPSession();
    await s.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
    await page.evaluate(() => { const c = document.querySelector('button[aria-label="Копировать изображение"]');
      (c?.parentElement.querySelector('button[aria-label="Скачать"]') || [...document.querySelectorAll('button[aria-label="Скачать"]')].at(-1)).click(); });
    let f; for (let i = 0; i < 60 && !(f = fs.readdirSync(dir).find((x) => !x.endsWith('.crdownload'))); i++) await sleep(500);
    await s.send('Browser.setDownloadBehavior', { behavior: 'default' });
    if (!f) throw new Error('кнопка «Скачать» не дала файл — ' + page.url());
    fs.copyFileSync(`${dir}/${f}`, out); fs.rmSync(dir, { recursive: true });
  }
  console.log('готово', out, url);
  b.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
