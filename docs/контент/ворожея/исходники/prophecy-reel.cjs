// Ролик «Пророчество дня»: node prophecy-reel.cjs <номер пророчества в data.js> <имя файла> [рубашка 0–4] [кадр, с — только картинка]
// Кадры из prophecy-reel.html (24 к/с) → ffmpeg; звук — вступление «Ворожеи» из WAV (15.3–27.1 с: удар барабанов в 16.55,
// голос вступает после 27.1), +5,5 дБ до уровня прошлых роликов (~−15 LUFS), AAC 384 кбит/с.
const { spawn } = require('node:child_process');
const R = '/Users/vladislavzherebtsov/Cursor Проекты/Осколки Хаоса/';
const puppeteer = require(R + 'node_modules/puppeteer-core');
const [p, name, back = '0', still] = process.argv.slice(2);
const FPS = 24, DUR = 11.8, OUT = `${R}docs/контент/ворожея/ролики/${name}.mp4`;
(async () => {
  const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--allow-file-access-from-files'] });
  const pg = await b.newPage(); await pg.setViewport({ width: 1080, height: 1920 });
  const errs = []; pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(`file://${__dirname}/prophecy-reel.html?p=${p}&back=${back}`, { waitUntil: 'networkidle0' });
  await pg.evaluate(() => document.fonts.ready);
  if (errs.length) throw new Error(errs.join('\n'));
  const el = await pg.$('#f');
  if (still) { await pg.evaluate(t => frame(t), +still); await el.screenshot({ path: `${name}.png` }); await b.close(); return; }
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', FPS, '-c:v', 'mjpeg', '-i', '-',
    '-ss', '15.3', '-t', DUR, '-i', `${R}docs/контент/песни/Ворожея.wav`,
    '-filter_complex', `[0:v]noise=alls=3:allf=t,format=yuv420p[v];[1:a]volume=5.5dB,alimiter=limit=0.84:level=false,afade=t=in:d=0.3,afade=t=out:st=${DUR - 1.4}:d=1.4[a]`,
    '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '19', '-profile:v', 'high',
    '-c:a', 'aac', '-b:a', '384k', '-ar', '48000', '-t', DUR, '-movflags', '+faststart', OUT], { stdio: ['pipe', 'inherit', 'inherit'] });
  for (let i = 0; i < Math.round(DUR * FPS); i++) {
    await pg.evaluate(t => frame(t), i / FPS);
    const buf = await el.screenshot({ type: 'jpeg', quality: 95 });
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
  }
  ff.stdin.end(); await new Promise(r => ff.on('close', r)); await b.close(); console.log(OUT);
})();
