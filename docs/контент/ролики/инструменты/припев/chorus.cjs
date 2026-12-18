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
  // 13.12 переделан (Владислав: «припев толком не поиграл, должно цеплять с первых слов»): удар молота на первом слове,
  // смена раз в такт в припеве, дальше — хор «Трон ещё ждёт» на самой громкой части песни; картинки новые, по строкам
  tron: { name: 'Трон ещё ждёт', wav: 'Трон ещё ждет', t0: 130.0, t1: 163.5, img: 'new/', textY: 1270, hits: [130.47, 137.40], shots: [
    [130.0, 'c01-strike.jpg', .5, .3, 1.18, 1.04], [131.57, 'c02-lead.jpg', .5, .45, 1, 1.1], [133.33, 'c03-ash.jpg', .5, .3, 1.04, 1.16],
    [135.36, 'c04-inferno.jpg', .5, .4, 1.15, 1.02], [137.40, 'c05-thunder.jpg', .5, .25, 1.02, 1.14], [139.70, 'c06-march.jpg', .5, .3, 1, 1.12],
    [141.46, 'c07-miri-castle.jpg', .6, .3, 1.12, 1], [144.90, 'c08-throne.jpg', .5, .52, 1, 1.18], [147.48, 'c09-circlet.jpg', .4, .9, 1.12, 1.03],
    [151.47, 'c10-ayla-eyes.jpg', .5, 1, 1.04, 1.14], [155.47, 'c11-sisters-dawn.jpg', .5, .35, 1.14, 1], [159.47, 'c12-hand.jpg', .5, .52, 1.12, 1]],
    // хор после припева повторяет «Трон ещё ждёт» каждые 4 такта (8 с) — титрами тоже
    extra: [152.9, 160.9].map((a) => ({ a, b: a + 1.4, words: [{ w: 'Трон', a }, { w: 'ещё', a: a + 0.4 }, { w: 'ждёт', a: a + 0.94 }] })) },
  // 15.12 переделан по примеру «Трона»: был первый куплет (36–65 с) — взят последний припев целиком и громкий вокальный
  // финал после него; картинки новые, по строкам (Ильви заманивает лесоруба → хвост → огонь → корни → рассвет)
  ryzhiy: { name: 'Рыжий мех', wav: 'Рыжий мех', t0: 140.5, t1: 178.4, img: 'new/', textY: 1270, split: true, hits: [149.30, 160.94], shots: [
    [140.5, 'c01-lead.jpg', .5, .3, 1.15, 1.03], [143.02, 'c02-thicket.jpg', .5, .5, 1, 1.12], [144.84, 'c03-reveal.jpg', .5, .4, 1.12, 1],
    [147.06, 'c04-entranced.jpg', .5, .35, 1, 1.15], [149.30, 'c05-embrace.jpg', .5, .3, 1.18, 1.04], [151.56, 'c06-roots.jpg', .5, .6, 1, 1.12],
    [153.88, 'c07-tail-knot.jpg', .5, .5, 1.15, 1.02], [156.18, 'c08-caught.jpg', .5, .35, 1, 1.12], [158.38, 'c09-scream.jpg', .5, .5, 1, 1.15],
    [160.68, 'c10-fire-face.jpg', .5, .35, 1.15, 1.02], [162.88, 'c11-into-roots.jpg', .5, .5, 1.12, 1], [165.20, 'c12-no-way.jpg', .5, .6, 1, 1.12],
    [167.10, 'c13-dawn-leave.jpg', .5, .5, 1.12, 1], [172.40, 'c14-last-look.jpg', .5, .3, 1, 1.12]] },
};
const [key, probe] = process.argv.slice(2);
const C = SONGS[key]; if (!C) throw new Error(`песни нет: ${key} (есть: ${Object.keys(SONGS)})`);
const D = `${os.homedir()}/.local/oskolki-video/${key}/`;
const S = (() => { const w = {}; new Function('window', fs.readFileSync(D + 'song.js', 'utf8'))(w); return w.SONG; })();
// в титрах — с «ё» (в тексте песни на сайте её нет)
const YO = { еще: 'ещё', ждет: 'ждёт', ведет: 'ведёт', вперед: 'вперёд', моем: 'моём' };
// длинная строка → две половины (по «...», иначе по последней запятой): одна строка титра на каждую смену кадра
const halves = (l) => { const w = l.words, i = w.findIndex((x) => x.w.endsWith('...')), k = i >= 0 ? i : w.findLastIndex((x, j) => j < w.length - 1 && x.w.endsWith(','));
  return k < 0 ? [l] : [w.slice(0, k + 1), w.slice(k + 1)].map((p) => ({ ...l, a: p[0].a, b: p.at(-1).b, words: p })); };
const beatBefore = (t) => S.beats.filter((b) => b <= t - 0.05 && b > t - 0.7).at(-1) ?? t - 0.15;
const cfg = { ...C, aura: S.aura, dir: `file://${D}${C.img || 'img/'}`, textY: C.textY || 1180,
  shots: C.shots.map(([t, ...r], i) => [i ? beatBefore(t) : C.t0, ...r]),
  lines: [...S.lines.filter((l) => l.words[0].a >= C.t0 - 0.1 && l.words[0].a < C.t1).flatMap((l) => C.split ? halves(l) : [l]), ...C.extra || []]
    .map((l) => ({ ...l, words: l.words.map((w) => ({ ...w, w: YO[w.w] || w.w })) })) };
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
    '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '21', '-profile:v', 'high',
    '-c:a', 'aac', '-b:a', '384k', '-ar', '48000', '-t', DUR, '-movflags', '+faststart', OUT], { stdio: ['pipe', 'inherit', 'inherit'] });
  for (let i = 0; i < Math.round(DUR * FPS); i++) {
    await pg.evaluate((s) => frame(s), C.t0 + i / FPS);
    const buf = await el.screenshot({ type: 'jpeg', quality: 93 });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end(); await new Promise((r) => ff.on('close', r)); await b.close(); console.log(OUT);
})();
