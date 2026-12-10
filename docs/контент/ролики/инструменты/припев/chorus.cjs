// Ролик-припев 1080×1920 из материалов полного видео: node chorus.cjs <песня> [кадр-проба, с песни → png]
// Берёт из ~/.local/oskolki-video/<папка>/: song.js (время слов, доли) и img/; звук — WAV из docs/контент/песни/,
// громкость — двухпроходно к −14 LUFS, пик −1.5 дБ; AAC 384 кбит/с (правило 9.12). Готовое — docs/контент/ролики/припевы/.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os');
const R = '/Users/vladislavzherebtsov/Cursor Проекты/Осколки Хаоса/';
const puppeteer = require(R + 'node_modules/puppeteer-core');

// кадр — [время в песне (начало строки), картинка, фокус x, фокус y]; смена подтягивается к доле перед словом
const SONGS = {
  boynya: { name: 'Багровая бойня', wav: 'Багровая бойня', t0: 121.2, t1: 148.6, shots: [
    [121.4, 'vizius-fire.jpg'], [126.0, 'out.jpg'], [130.3, 'feast-toast.jpg', .5, .35], [134.6, 'elrond.jpg', .5, .3], [138.8, 'vizius.jpg', .5, .1], [143.4, 'ayla-eyes.jpg', .5, .35]] },
  tron: { name: 'Трон ещё ждёт', wav: 'Трон ещё ждет', t0: 130.2, t1: 148.6, shots: [
    [130.5, 'vulkan.jpg', .5, .35], [133.3, 'sisters-fire.jpg', .5, .3], [137.4, 'squad-castle.jpg'], [141.5, 'cover.jpg', .5, .3], [144.9, 'throne-shadows.jpg', .5, .4]] },
  ryzhiy: { name: 'Рыжий мех', wav: 'Рыжий мех', t0: 36.1, t1: 65.3, shots: [
    [36.4, 'a1.jpg', .5, .35], [40.7, 'a2.jpg', .5, .3], [45.7, 'b5.jpg', .55, .4], [49.75, 'a3.jpg', .5, .35], [54.75, 'e2.jpg'], [57.1, 'b2.jpg', .45, .5], [61.4, 'b3.jpg', .62, .4]] },
};
const [key, probe] = process.argv.slice(2);
const C = SONGS[key]; if (!C) throw new Error(`песни нет: ${key} (есть: ${Object.keys(SONGS)})`);
const D = `${os.homedir()}/.local/oskolki-video/${key}/`;
const S = (() => { const w = {}; new Function('window', fs.readFileSync(D + 'song.js', 'utf8'))(w); return w.SONG; })();
const beatBefore = (t) => S.beats.filter((b) => b <= t - 0.05 && b > t - 0.7).at(-1) ?? t - 0.15;
const cfg = { ...C, aura: S.aura, dir: `file://${D}img/`, textY: 1180,
  shots: C.shots.map(([t, ...r], i) => [i ? beatBefore(t) : C.t0, ...r]),
  lines: S.lines.filter((l) => l.words[0].a >= C.t0 - 0.1 && l.words[0].a < C.t1) };
const OUT = `${R}docs/контент/ролики/припевы/${key}.mp4`, FPS = 30, DUR = +(C.t1 - C.t0).toFixed(2);
const WAV = `${R}docs/контент/песни/${C.wav}.wav`;

(async () => {
  const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--allow-file-access-from-files'] });
  const pg = await b.newPage(); await pg.setViewport({ width: 1080, height: 1920 });
  const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.evaluateOnNewDocument((c) => { window.CFG = c; }, cfg);
  await pg.goto(`file://${__dirname}/chorus.html`, { waitUntil: 'networkidle0' });
  await pg.evaluate(() => document.fonts.ready);
  if (errs.length) throw new Error(errs.join('\n'));
  const el = await pg.$('#f');
  if (probe) { for (const t of probe.split(',')) { await pg.evaluate((s) => frame(s), +t); await el.screenshot({ path: `${key}-${t}.png` }); } await b.close(); return; }
  // громкость: первый проход меряет, второй ставит линейно (без «качания»)
  const m = spawnSync('ffmpeg', ['-hide_banner', '-ss', C.t0, '-t', DUR, '-i', WAV, '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const j0 = m.lastIndexOf('{'), L = JSON.parse(m.slice(j0, m.indexOf('}', j0) + 1));
  const ln = `loudnorm=I=-14:TP=-1.5:LRA=11:linear=true:measured_I=${L.input_i}:measured_TP=${L.input_tp}:measured_LRA=${L.input_lra}:measured_thresh=${L.input_thresh}:offset=${L.target_offset}`;
  fs.mkdirSync(`${R}docs/контент/ролики/припевы`, { recursive: true });
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', FPS, '-c:v', 'mjpeg', '-i', '-', '-ss', C.t0, '-t', DUR, '-i', WAV,
    '-filter_complex', `[0:v]noise=alls=3:allf=t,format=yuv420p[v];[1:a]${ln},aresample=48000,afade=t=in:d=0.15,afade=t=out:st=${DUR - 1.2}:d=1.2[a]`,
    '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '19', '-profile:v', 'high',
    '-c:a', 'aac', '-b:a', '384k', '-ar', '48000', '-t', DUR, '-movflags', '+faststart', OUT], { stdio: ['pipe', 'inherit', 'inherit'] });
  for (let i = 0; i < Math.round(DUR * FPS); i++) {
    await pg.evaluate((s) => frame(s), C.t0 + i / FPS);
    const buf = await el.screenshot({ type: 'jpeg', quality: 93 });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end(); await new Promise((r) => ff.on('close', r)); await b.close(); console.log(OUT);
})();
