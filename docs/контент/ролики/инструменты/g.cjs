// Управление окном Grok: node g.cjs shot | eval "<js>" | type "<текст>" | key Enter | click x y
const puppeteer = require('/Users/vladislavzherebtsov/Cursor Проекты/Осколки Хаоса/node_modules/puppeteer-core');
const OUT = __dirname + '/shot.png';
(async () => {
  const b = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9333', defaultViewport: null });
  const page = (await b.pages()).find((p) => p.url().includes('grok.com')) || (await b.pages())[0];
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === 'eval') console.log(JSON.stringify(await page.evaluate(a[0]), null, 1));
  if (cmd === 'type') await page.keyboard.type(a[0], { delay: 15 });
  if (cmd === 'key') await page.keyboard.press(a[0]);
  if (cmd === 'click') await page.mouse.click(+a[0], +a[1]);
  if (cmd === 'goto') await page.goto(a[0], { waitUntil: 'domcontentloaded' });
  if (cmd !== 'eval') { await new Promise((r) => setTimeout(r, +(a[1] || 800))); await page.screenshot({ path: OUT }); console.log(page.url()); }
  b.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
