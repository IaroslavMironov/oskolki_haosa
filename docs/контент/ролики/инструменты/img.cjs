// node img.cjs "/abs/ref1.jpg,/abs/ref2.jpg" "<prompt>" <out.jpg> "<Тег>"
// Новый интерфейс Grok (25.11): файлы → «Изображение» → 9:16 → запрос → ждём → тег → скачать. Без Escape (он закрывает пост).
const puppeteer = require('/Users/vladislavzherebtsov/Cursor Проекты/Осколки Хаоса/node_modules/puppeteer-core');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms + Math.random() * 600));
const [refs, prompt, out, tag] = process.argv.slice(2);
(async () => {
  const b = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9333', defaultViewport: null });
  const page = (await b.pages()).find((p) => p.url().includes('grok.com'));
  await page.bringToFront();
  { const cdp = await page.createCDPSession(); const { windowId } = await cdp.send('Browser.getWindowForTarget'); const w = await page.evaluate(() => innerWidth); if (w < 1400) { await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } }); await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: 1512, height: 950 } }); } } // узкое окно → мобильная раскладка Grok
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
  for (let i = 0; i < 4 && !await page.evaluate(() => document.querySelector('button[aria-label="Соотношение сторон"]').innerText.includes('9:16')); i++) {
    await label('Соотношение сторон');
    if (await until(() => [...document.querySelectorAll('[role=menuitemradio]')].some((e) => e.innerText.startsWith('9:16')), null, 4)) { await item('9:16'); }
    await sleep(1200);
  }
  if (!await page.evaluate(() => document.querySelector('button[aria-label="Соотношение сторон"]').innerText.includes('9:16'))) throw new Error('9:16 не выбрался');
  await click(() => document.querySelector('[contenteditable=true]'), null, 'поле'); await sleep(500);
  await page.keyboard.sendCharacter(prompt); await sleep(1200);
  if (await page.evaluate(() => document.querySelector('[contenteditable=true]').innerText.length) < 20) throw new Error('запрос не вписался');
  await label('Отправить');
  console.log('отправлено');
  if (!await until(() => /\/post\//.test(location.href) && [...document.querySelectorAll('img')].some((x) => /generated/.test(x.src) && x.getBoundingClientRect().width > 300) && !!document.querySelector('button[aria-label="Больше опций"]'), null, 150)) throw new Error('картинка не дождалась');
  }
  await sleep(3000);
  const url = page.url();
  // тег
  if (tag) {
    for (let i = 0; i < 5; i++) {
      await label('Больше опций');
      if (await until(() => [...document.querySelectorAll('[role=menuitem]')].some((e) => e.innerText.includes('Добавить в тег')), null, 3)) break;
      await sleep(1500);
    }
    await item('Добавить в тег');
    await until((t) => [...document.querySelectorAll('[role=menu] [role]')].some((e) => e.innerText.trim() === t), tag, 5);
    await click((t) => [...document.querySelectorAll('[role=menu] [role]')].find((e) => e.innerText.trim() === t), tag, 'тег ' + tag);
    await sleep(1500);
    if (!page.url().includes('/post/')) await page.goto(url, { waitUntil: 'domcontentloaded' });
  }
  // скачать с куками
  const src = await page.evaluate(() => [...document.querySelectorAll('img')].filter((e) => /generated/.test(e.src)).sort((a, c) => c.getBoundingClientRect().width - a.getBoundingClientRect().width)[0].src);
  const s = await page.createCDPSession();
  const { cookies } = await s.send('Network.getCookies', { urls: [src] });
  const r = await fetch(src, { headers: { cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; '), 'user-agent': await b.userAgent(), referer: 'https://grok.com/' } });
  if (!r.ok) throw new Error('скачивание HTTP ' + r.status);
  fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
  console.log('готово', out, url);
  b.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
