# Сведение трека из 4 дорожек (голос, барабаны, бас, остальное) — рецепт одобренных мастеров:
# «В тени его короны» 18 и «Тик так» 1 (27.11.2026). Дорожки — деление готового трека (demucs htdemucs_ft), не стемы Suno.
#
#   python mix.py <out.wav> <punch> <target_LUFS> <папка_дорожек> [плотные места 'a-b:dBгитары:dBбас,...']
#   В тени 18:  mix.py out.wav 0.9 -10.6 <папка> '71-79:-1.5:-1,175-214:-4:-3'
#   Тик так 1:  MIXAUTO='19-75:-2.5,125-160:-1.5' mix.py out.wav 0.9 -10.6 <папка> '4-20:-2:0,115-124:-5:-2,231-244:-5:-3'
#
# Барабанам — удар (атака громче хвоста), голосу — место по центру, гитары шире; сжимаем мягко, чтобы припев оставался громче
# куплета; свой предел громкости на 4× частоте (limit). Limiter из pedalboard не брать: это компрессор 4:1 с атакой 2 мс
# от −14 дБ, на громкости хрипит голос (Владислав, «Тик так 1», 28.11).
# MIXAUTO='a-b:dB,...' — весь микс тише на участках (куплеты, если припев громче куплета меньше чем на ~5 дБ).
# 27.11 не понравилось, не предлагать: стемы Suno, подгонка тона под чужие треки, Apollo/RoFormer/«новый верх» ради чистоты.
import os, sys, subprocess, re, numpy as np, torch, torchaudio.functional as TF
from pedalboard import Pedalboard, HighpassFilter, LowShelfFilter, PeakFilter, HighShelfFilter, Compressor, Gain
from scipy.ndimage import minimum_filter1d, uniform_filter1d
from pedalboard.io import AudioFile

out, punch, target, D = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), sys.argv[4].rstrip('/') + '/'
DENSE = [tuple(map(float, x.replace('-', ' ', 1).replace(':', ' ').split())) for x in (sys.argv[5] if len(sys.argv) > 5 else '').split(',') if x]
def rd(n):
    with AudioFile(D + n + '.wav') as f: return f.read(f.frames), f.samplerate
voc, sr = rd('vocals'); drm, _ = rd('drums'); bas, _ = rd('bass'); oth, _ = rd('other')

def onepole(x, tau):  # сглаживание огибающей
    a = float(np.exp(-1 / (tau * sr)))
    t = torch.from_numpy(x.astype(np.float64))
    return TF.lfilter(t, torch.tensor([1.0, -a], dtype=torch.float64), torch.tensor([1 - a, 0.0], dtype=torch.float64), clamp=False).numpy()

def transient(x, k):  # атака громче хвоста: быстрая огибающая / медленная
    e = np.abs(x).max(axis=0, keepdims=True)
    g = np.clip((onepole(e, .002) / (onepole(e, .040) + 1e-6)) ** k, 1, 2.2)
    return (x * onepole(g, .001)).astype(np.float32)

def width(x, s):  # шире стерео: сторона громче середины
    m, d = (x[0] + x[1]) / 2, (x[0] - x[1]) / 2 * s
    return np.stack([m + d, m - d]).astype(np.float32)

def auto(sections):  # громкость по участкам, плавный вход/выход 1 с
    t = np.arange(drm.shape[1]) / sr; g = np.zeros_like(t)
    for a, b, db in sections: g += db * np.clip(np.minimum(t - a + 1, b - t + 1), 0, 1)
    return (10 ** (g / 20)).astype(np.float32)

drm = Pedalboard([HighpassFilter(30), PeakFilter(400, -1.5, 1)])(transient(drm, punch), sr)
bas = Pedalboard([HighpassFilter(32), LowShelfFilter(50, -2.5, .7), Compressor(-24, 3, 15, 200)])(bas, sr)
oth = width(Pedalboard([HighpassFilter(70), PeakFilter(300, -1.5, 1), PeakFilter(2800, -2.0, 1)])(oth, sr), 1.15)
voc = Pedalboard([HighpassFilter(90), PeakFilter(250, -1.5, 1), Compressor(-22, 2.5, 8, 120), HighShelfFilter(11000, 2.0, .7), Gain(1.0)])(voc, sr)
# плотные места без голоса (стена гитар + бас): гитары и бас тише, низ чище
oth = oth * auto([(a, b, o) for a, b, o, _ in DENSE])
bas = bas * auto([(a, b, q) for a, b, _, q in DENSE])
mix = voc + drm + bas + oth
low = Pedalboard([LowShelfFilter(70, -4.0, .7), PeakFilter(280, -2.0, .9)])(mix, sr)
k = 1 - auto([(a, b, -100) for a, b, o, _ in DENSE if o <= -3])  # 0 → 1 плавно на самых плотных местах
mix = (mix * (1 - k) + low * k).astype(np.float32)
if os.environ.get('MIXAUTO'):
    mix = (mix * auto([tuple(map(float, x.replace('-', ' ', 1).replace(':', ' ').split())) for x in os.environ['MIXAUTO'].split(',')])).astype(np.float32)
mix = Pedalboard([HighpassFilter(28), LowShelfFilter(45, -2, .7), PeakFilter(1100, 1.2, .5), HighShelfFilter(10000, 1.5, .7), Compressor(-16, 1.5, 30, 200)])(mix, sr)

def measure(a):
    with AudioFile(out, 'w', sr, a.shape[0], bit_depth=24) as f: f.write(a)
    r = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', out, '-af', 'ebur128=peak=true', '-f', 'null', '-'], capture_output=True, text=True).stderr
    return float(re.findall(r'I:\s+(-?[\d.]+) LUFS', r)[-1]), float(re.findall(r'Peak:\s+(-?[\d.]+) dBFS', r)[-1])
def limit(x, s, ceil_db=-1.2, R=.03):  # пик не выше ceil_db: усиление меняется плавно (R) и заранее, без искажения формы волны
    raw = np.minimum(1, 10 ** (ceil_db / 20) / (np.abs(x).max(axis=0) + 1e-9))
    w = int(R * s)
    return (x * uniform_filter1d(minimum_filter1d(raw, 2 * w + 1), w)).astype(np.float32)  # min по ±w → среднее ≤ raw
g = 0.0
for _ in range(6):
    up = TF.resample(torch.from_numpy(mix), sr, sr * 4).numpy()
    up = limit(up * 10 ** (g / 20), sr * 4)
    z = TF.resample(torch.from_numpy(up), sr * 4, sr).numpy()
    I, tp = measure(z); print(f'gain {g:+.1f} → I {I} LUFS, true peak {tp}')
    if abs(I - target) < .2: break
    g += target - I
