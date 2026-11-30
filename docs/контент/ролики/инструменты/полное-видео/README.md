# Полное видео с текстом песни (16:9, YouTube)

Рабочая папка песни — вне репозитория (`~/.local/oskolki-video/<песня>/`): `song.wav`, картинки в `img/`, `lyrics.txt`.
1. Голос: `demucs --two-stems vocals -n htdemucs_ft -o sep song.wav`.
2. Время слов: `python align.py` (torchaudio MMS_FA — известный текст по голосу, точнее whisper) → `words.json`.
3. Доли и громкость: функции `tools/beats.py` по всему треку → `music.json`.
4. Сцены, цвет героя, название: `song.mjs` → `song.js` (режим A — страница слева, текст справа; B — на весь экран).
5. Пробные кадры: `node frames.mjs 38,72,161`; всё видео: `node frames.mjs all 30 | ffmpeg … -i song.wav … full.mp4`.
