// node frames.mjs t1,t2,...  → кадры-пробы png;  node frames.mjs all <fps> → поток jpeg в ffmpeg (stdout)
import fs from 'fs';
import puppeteer from 'puppeteer-core';
const D = process.cwd();
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--allow-file-access-from-files'] });
const p = await b.newPage(); await p.setViewport({ width: 1920, height: 1080 });
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
await p.goto(`file://${D}/render.html`, { waitUntil: 'networkidle0' }); await p.evaluate(() => window.ready);
const el = await p.$('#c');
if (process.argv[2] === 'all') {
  const fps = +process.argv[3] || 30, dur = await p.evaluate(() => SONG.dur), t0 = +process.argv[4] || 0, t1 = +process.argv[5] || dur, n = Math.round((t1 - t0) * fps);
  for (let i = 0; i < n; i++) {
    const data = await p.evaluate(async t => { await prep(t); render(t); return document.getElementById('c').toDataURL('image/jpeg', .94); }, t0 + i / fps);
    process.stdout.write(Buffer.from(data.split(',')[1], 'base64'));
    if (i % 300 === 0) process.stderr.write(`${i}/${n}\n`);
  }
} else {
  for (const t of process.argv[2].split(',').map(Number)) { await p.evaluate(async t => { await prep(t); render(t); }, t); fs.mkdirSync(`${D}/test`, { recursive: true }); await el.screenshot({ path: `${D}/test/t${t}.png` }); }
}
if (errs.length) process.stderr.write('ОШИБКИ: ' + errs.join(' | ') + '\n');
await b.close();
