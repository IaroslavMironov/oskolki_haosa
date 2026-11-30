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
const scenes = [ // каждая картинка — один раз; камера медленно идёт по картинке сверху вниз через несколько строк
  sc(0, 21, 'forest', 'B', .15, .45), sc(21, 34.6, 'castle', 'B', .1, .45),
  sc(34.6, 47.6, 'elrond', 'A', 0, 1, 1.3, 1.34), sc(47.6, 60.7, 'vizius', 'A', 0, 1, 1.3, 1.34),
  sc(60.7, 79, 'battle', 'B', .3, .8, 1, 1.05),
  sc(79, 95.5, 'feast-toast', 'B', .12, .32), sc(95.5, 104.2, 'feast-toast', 'A', .5, 1, 1.3, 1.32),
  sc(104.2, 112.7, 'feast-heir', 'A', 0, .8, 1.3, 1.34), sc(112.7, 121.4, 'vizius-fire', 'A', 0, .9, 1.3, 1.34),
  sc(121.4, 125.8, 'out', 'A', .2, .7, 1.25, 1.28), sc(125.8, 130.1, 'ilvy-meet', 'A', .2, .7, 1.25, 1.28),
  sc(130.1, 148, 'ayla-young', 'B', .46, .5, 1, 1.04),
  sc(148, 170, 'ayla-eyes', 'B', .45, .48, 1, 1.06),
];
const SONG = { dir: 'img/', aura: '#ff2338', dur: 169.72, title: ['ЛЕТОПИСЬ ОТРЯДА · ГЛАВА I', 'БАГРОВАЯ БОЙНЯ'], next: 'ДАЛЬШЕ — ГЛАВА II · ГОДЫ СКИТАНИЙ',
  intro: { crack: 1.6, reveal: 7, titleOut: 9.5 }, outro: { t0: 164.2 }, sparksFrom: 0, sparksTo: 999,
  scenes, lines, beats: music.beats, level: music.level, mid: music.mid, voc: music.voc };
fs.writeFileSync('song.js', 'window.SONG=' + JSON.stringify(SONG) + ';');
console.log(lines.length, 'строк');
