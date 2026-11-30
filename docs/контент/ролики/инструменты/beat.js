// node beat.js <start> <dur> : темп и сетка долей по энергии (без библиотек)
const [S, D] = process.argv.slice(2).map(Number);
const { execFileSync } = require('child_process');
const raw = execFileSync('ffmpeg', ['-v','error','-ss',String(S),'-t',String(D),'-i','song.wav','-af','highpass=f=40,lowpass=f=200','-f','s16le','-ac','1','-ar','8000','-'], { maxBuffer: 1e9 });
const n = raw.length / 2, hop = 80; // 10 мс
const env = [];
for (let i = 0; i + hop <= n; i += hop) { let s = 0; for (let k = i; k < i + hop; k++) { const v = raw.readInt16LE(k * 2) / 32768; s += v * v; } env.push(Math.sqrt(s / hop)); }
const on = env.map((v, i) => Math.max(0, v - (env[i - 1] ?? v)));
let best = [0, 0];
for (let lag = 33; lag <= 100; lag++) { let s = 0; for (let i = lag; i < on.length; i++) s += on[i] * on[i - lag]; if (s > best[1]) best = [lag, s]; }
const period = best[0] / 100, bpm = 60 / period;
let ph = [0, -1];
for (let p = 0; p < best[0]; p++) { let s = 0; for (let i = p; i < on.length; i += best[0]) s += on[i]; if (s > ph[1]) ph = [p, s]; }
console.log('BPM', bpm.toFixed(1), 'доля', period.toFixed(3), 'первая доля', (S + ph[0] / 100).toFixed(2));
// уточнение темпа: перебор с шагом 0.1 BPM вокруг
let fine = [bpm, 0, 0];
for (let b = bpm - 3; b <= bpm + 3; b += 0.05) { const per = 60 / b * 100; for (let p = 0; p < per; p += 1) { let s = 0; for (let t = p; t < on.length; t += per) s += on[Math.round(t)] || 0; if (s > fine[1]) fine = [b, s, p]; } }
console.log('точнее BPM', fine[0].toFixed(2), 'первая доля', (S + fine[2] / 100).toFixed(3));
