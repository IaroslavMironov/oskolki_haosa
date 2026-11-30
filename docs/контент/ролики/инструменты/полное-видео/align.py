# Точное время каждого слова: принудительное выравнивание известного текста по дорожке голоса (torchaudio MMS_FA).
import json, re, torch, torchaudio, numpy as np, subprocess
from torchaudio.pipelines import MMS_FA as B
TR = dict(zip('абвгдеёжзийклмнопрстуфхцчшщъыьэюя', ['a','b','v','g','d','e','e','zh','z','i','y','k','l','m','n','o','p','r','s','t','u','f','h','ts','ch','sh','sch','','y','','e','yu','ya']))
lines = [l for l in open('lyrics.txt').read().split('\n') if l.strip()]
words = [(li, w) for li, l in enumerate(lines) for w in l.split()]
rom = lambda w: ''.join(TR.get(c, '') for c in w.lower()) or 'a'
raw = subprocess.run(['ffmpeg','-v','quiet','-i','sep/htdemucs_ft/song/vocals.wav','-ac','1','-ar','16000','-f','f32le','-'], capture_output=True).stdout
wav = torch.from_numpy(np.frombuffer(raw, np.float32).copy())[None]
model = B.get_model(with_star=True); d = B.get_dict(star=None) if False else B.get_dict()
with torch.inference_mode():
    em, _ = model(wav)
toks = [[d[c] for c in rom(w)] for _, w in words]
# звёздочка между словами — допускает проигрыши/подпевки
flat = []; 
for t in toks: flat += t
al, sc = torchaudio.functional.forced_align(em, torch.tensor([flat], dtype=torch.int32), blank=0)
spans = torchaudio.functional.merge_tokens(al[0], sc[0].exp())
r = wav.shape[1] / em.shape[1] / 16000
out = []; k = 0
for (li, w), t in zip(words, toks):
    s = spans[k:k + len(t)]; k += len(t)
    out.append({'line': li, 'w': w, 'a': round(s[0].start * r, 2), 'b': round(s[-1].end * r, 2), 'sc': round(float(np.mean([x.score for x in s])), 2)})
json.dump(out, open('words.json', 'w'), ensure_ascii=False)
for li, l in enumerate(lines):
    ws = [o for o in out if o['line'] == li]
    print(f"{ws[0]['a']:6.2f}-{ws[-1]['b']:6.2f} " + ' '.join(f"{o['w']}@{o['a']}({o['sc']})" for o in ws))
