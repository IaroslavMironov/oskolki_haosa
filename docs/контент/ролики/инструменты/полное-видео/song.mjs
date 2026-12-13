import fs from 'fs';
const words = JSON.parse(fs.readFileSync('words.json')).filter(o => /[а-яё]/i.test(o.w));
const music = JSON.parse(fs.readFileSync('music.json'));
const lines = [];
for (const o of words) (lines[o.line] ||= { words: [] }).words.push({ w: o.w, a: o.a, b: o.b });
for (const l of lines) { l.a = l.words[0].a; l.b = l.words.at(-1).b; }
// сильные слова — большая вспышка искр
const STRONG = new Set(['клинок', 'бойне', 'земля', 'короля', 'огне', 'мир', 'трон', 'крови', 'палача', 'бастион', 'закат', 'ушло', 'обман', 'юг']);
for (const l of lines) for (const o of l.words) if (STRONG.has(o.w.toLowerCase().replace(/[^а-яё]/g, ''))) o.strong = 1;
const sc = (t0, t1, img, mode, fy0, fy1, z0 = 1, z1 = 1.07) => ({ t0, t1, img, mode, fy0, fy1, z0, z1 });
const scenes = [ // каждая картинка — один раз; куплеты — картинка на 2 строки, припевы — на каждую строку (Владислав 12.12)
  // движение по смыслу кадра (Владислав 12.12): z0→z1 — приближение или отдаление, fy — где «якорь» по высоте (лицо, предмет)
  sc(0, 14, 'forest', 'B', .28, .28, 1.25, 1), sc(14, 24, 'throne-day', 'B', .5, .5, 1, 1.15),
  sc(24, 34.6, 'courtyard', 'B', .5, .5, 1.15, 1),
  sc(34.6, 43.5, 'elrond', 'A', .3, .3, 1.5, 1.1), sc(43.5, 52.2, 'vizius', 'A', .24, .24, 1.05, 1.5),
  sc(52.2, 60.7, 'raven-nocage', 'A', .2, .2, 1.45, 1.05),
  sc(60.7, 65.25, 'war-map', 'B', .5, .5, 1, 1.12), sc(65.25, 69.5, 'battle', 'B', .35, .75, 1, 1.05),
  sc(69.5, 74, 'dagger-wipe', 'B', .55, .55, 1, 1.12), sc(74, 79, 'village-glow', 'B', .5, .5, 1.15, 1),
  sc(79, 87, 'hall-feast', 'B', .45, .45, 1, 1.12), sc(87, 95.5, 'vizius-shadow', 'B', .4, .4, 1.15, 1),
  // второй куплет — премьерный клип 1.12 (идёт в такт песне с 95.45 с; кадры выше его субтитров)
  { ...sc(95.5, 129.3, 'clip', 'A', .5, .5, 1, 1), vid: { dir: 'vid/clip', off: 95.45, fps: 24, n: 813 } },
  sc(129.3, 134.5, 'ayla-young', 'B', .44, .44, 1, 1.15), sc(134.5, 138.7, 'banner-burning', 'B', .45, .45, 1, 1.12),
  sc(138.7, 143.2, 'castle-burning', 'B', .5, .5, 1.15, 1), sc(143.2, 151, 'sisters-look-back', 'B', .5, .5, 1, 1.12),
  sc(151, 170, 'ayla-eyes', 'B', .45, .45, 1, 1.2),
];
const SONG = { dir: 'img/', aura: '#ff2338', dur: 169.72, title: ['ЛЕТОПИСЬ ОТРЯДА · ГЛАВА I', 'БАГРОВАЯ БОЙНЯ'], next: 'ДАЛЬШЕ — ГЛАВА II · ГОДЫ СКИТАНИЙ',
  intro: { crack: 1.6, reveal: 7, titleOut: 9.5 }, outro: { t0: 164.2 }, sparksFrom: 0, sparksTo: 999,
  scenes, lines, beats: music.beats, level: music.level, mid: music.mid, voc: music.voc };
fs.writeFileSync('song.js', 'window.SONG=' + JSON.stringify(SONG) + ';');
console.log(lines.length, 'строк');
