// node vid.cjs <картинка.jpg> <6s|10s> "<движение>" <out.mp4>  — Imagine → Видео: кадр как первый, 720p, без звука
const puppeteer = require('/Users/vladislavzherebtsov/Cursor Проекты/Осколки Хаоса/node_modules/puppeteer-core');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms + Math.random() * 600));
const [img, dur, prompt, out] = process.argv.slice(2);
const log = (...a) => console.log(new Date().toTimeString().slice(0, 8), ...a);
(async () => {
  const b = await puppeteer.connect({ browserURL: 'http://[::1]:9333', defaultViewport: null });
  const page = (await b.pages()).find((p) => p.url().includes('grok.com'));
  // Окно не выводим вперёд (Владислав 1.12: перекидывало с его окна): страница считает себя в фокусе,
  // узкое окно → не трогаем окно, а подменяем ширину страницы (иначе мобильная раскладка Grok)
  { const cdp = await page.createCDPSession(); await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    if (await page.evaluate(() => innerWidth) < 1400) await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1512, height: 950, deviceScaleFactor: 0, mobile: false }); }
  const paint = () => page.screenshot({ type: 'jpeg', quality: 10 }).catch(() => {});
  const lab = (l) => page.evaluate((l) => { const e = document.querySelector(`button[aria-label="${l}"]`); if (!e) throw new Error('нет ' + l); e.click(); }, l);
  const pick = async (l, v) => {
    for (let i = 0; i < 4; i++) {
      await lab(l); await sleep(800); await paint(); await sleep(700); await paint();
      const ok = await page.evaluate((v) => { const e = [...document.querySelectorAll('[role=menuitemradio],[role=menuitem],[role=option]')].find((x) => x.innerText.trim().startsWith(v)); if (e) e.click(); return !!e; }, v);
      if (ok) return; await page.keyboard.press('Escape'); await sleep(1000);
    }
    throw new Error('не выбрал ' + v);
  };
  let before = [];
  if (img !== '-') {
  for (let i = 0; ; i++) { try { await page.goto('https://grok.com/imagine', { waitUntil: 'domcontentloaded' }); break; } catch (e) { if (i === 2) throw e; await sleep(3000); } }
  await sleep(5000);
  for (let i = 0; i < 10 && !(await page.$('button[aria-label="Видео"]')); i++) await sleep(1500);
  const inp = await page.$('input[type=file]'); await inp.uploadFile(img); await sleep(6000); await paint();
  if (await page.evaluate(() => document.querySelector('button[aria-label="Видео"]').getAttribute('aria-pressed') !== 'true')) { await lab('Видео'); await sleep(1500); await paint(); }
  log('кадр загружен');
  await pick('Разрешение видео', '720p'); await sleep(800);
  await pick('Длительность видео', dur); await sleep(800);
  if (await page.evaluate(() => document.querySelector('button[aria-label="Звук видео"]')?.getAttribute('aria-pressed') === 'true')) { await lab('Звук видео'); await sleep(800); }
  await page.evaluate(() => document.querySelector('textarea, [contenteditable=true]').focus()); await sleep(500);
  await page.keyboard.sendCharacter(prompt); await sleep(1500);
  const settings = await page.evaluate(() => ['Разрешение видео', 'Длительность видео', 'Звук видео', 'Соотношение сторон'].map((l) => { const e = document.querySelector(`button[aria-label="${l}"]`); return l + ':' + (e ? e.innerText.trim() || e.getAttribute('aria-pressed') : '-'); }).join(' '));
  log(settings);
  await page.screenshot({ path: __dirname + '/shot.png' });
  if (await page.evaluate(() => document.querySelector('[contenteditable=true]').innerText.length) < 20) throw new Error('запрос не вписался');
  // 20.12: Grok открывает результат в редакторе-холсте, видео — миниатюрой в полоске (≈34 px): ищем новое видео, а не крупное
  before = await page.evaluate(() => [...document.querySelectorAll('video')].map((x) => x.currentSrc || x.src));
  await lab('Отправить'); log('отправлено');
  }
  let src = null;
  for (let i = 0; i < 90 && !src; i++) {
    await sleep(5000); await paint();
    src = await page.evaluate((before) => { if (/Генерация\s*\d/.test(document.body.innerText)) return null; const v = [...document.querySelectorAll('video')].find((x) => /generated|assets\.grok/.test(x.currentSrc || x.src) && !before.includes(x.currentSrc || x.src) && x.duration > 3); return v ? (v.currentSrc || v.src) : null; }, before);
    if (i % 6 === 5) log('жду…', page.url().slice(0, 70));
  }
  if (!src) throw new Error('видео не дождался');
  log('готово', page.url());
  await sleep(3000);
  // 20.12: из node assets.grok.com не открывается (таймаут) — качаем из самой страницы, с её куками
  const b64 = await page.evaluate(async (u) => { const r = await fetch(u, { credentials: 'include' }); if (!r.ok) throw new Error('HTTP ' + r.status);
    const a = new Uint8Array(await r.arrayBuffer()); let s = ''; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode(...a.subarray(i, i + 32768)); return btoa(s); }, src);
  fs.writeFileSync(out, Buffer.from(b64, 'base64'));
  log('скачано', out, fs.statSync(out).size);
  b.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
