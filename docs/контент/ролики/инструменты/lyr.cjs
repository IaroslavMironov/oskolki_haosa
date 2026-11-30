// node lyr.cjs [t1,t2..] — кадры слоя текста (прозрачные PNG); без списка — все кадры 24 к/с
const puppeteer = require('/Users/vladislavzherebtsov/Cursor Проекты/Осколки Хаоса/node_modules/puppeteer-core');
const D = __dirname + '/';
(async () => {
  const test = process.argv[2];
  const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--allow-file-access-from-files'] });
  const p = await b.newPage(); await p.setViewport({ width: 1080, height: 1920 });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(`file://${D}lyr.html`, { waitUntil: 'networkidle0' }); await p.evaluate(() => window.ready);
  const dur = await p.evaluate(() => window.DUR);
  const list = test ? test.split(',').map(Number) : Array.from({ length: Math.round(dur * 24) }, (_, i) => i / 24);
  const dir = `${D}${test ? 'lyr_test' : 'lyr_out'}/`; require('fs').mkdirSync(dir, { recursive: true });
  const el = await p.$('#c');
  for (const [i, t] of list.entries()) {
    await p.evaluate(t => window.render(t), t);
    await el.screenshot({ path: dir + (test ? `t${t}.png` : String(i + 1).padStart(4, '0') + '.png'), omitBackground: true });
  }
  console.log(list.length, 'кадров', errs);
  await b.close();
})();
