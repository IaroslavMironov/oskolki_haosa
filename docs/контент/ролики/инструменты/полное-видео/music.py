#!/usr/bin/env python3
"""Доли и громкость песни для полного видео → music.json (beats, level, mid, voc).

Запуск в рабочей папке песни (там song.wav):  python3 <путь>/music.py
beats — [[время, сила 0..1]] по всему треку (тот же метод, что tools/beats.py для сайта);
level — общая громкость, mid — середина 200–2000 Гц; обе 30 значений в секунду, 0..1.
"""
import json, sys
from pathlib import Path
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[5] / 'tools'))
from beats import load, onset_env, tempo, track, FPS, SR  # noqa: E402

x = load('song.wav')
env = onset_env(x)
beats = track(env, tempo(env))
r = int(0.035 * FPS); res = []
for b in beats:
    a, z = max(0, b - r), min(len(env), b + r + 1)
    p = a + int(np.argmax(env[a:z]))
    res.append([round(p / FPS, 3), float(env[p])])
top = np.percentile([s for _, s in res], 90) or 1
res = [[t, round(min(1.0, s / top), 2)] for t, s in res]

hop = SR // 30
fr = np.lib.stride_tricks.sliding_window_view(x, 2048)[::hop] * np.hanning(2048)
spec = np.abs(np.fft.rfft(fr, axis=1)); f = np.fft.rfftfreq(2048, 1 / SR)
lvl = np.sqrt((fr ** 2).mean(axis=1)); mid = spec[:, (f > 200) & (f < 2000)].mean(axis=1)
norm = lambda v: np.convolve(v, np.ones(3) / 3, mode='same') / (np.percentile(v, 97) or 1)
json.dump({'beats': res, 'level': [round(float(min(1, v)), 3) for v in norm(lvl)],
           'mid': [round(float(min(1, v)), 3) for v in norm(mid)], 'voc': [0]}, open('music.json', 'w'))
print(len(res), 'долей', f'{len(x) / SR:.1f} с')
