import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { statSync, copyFileSync, mkdirSync, existsSync, readdirSync, unlinkSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { notSent } from './publish.js';
import { setting } from './secrets.js';

/*
 * Публичная ссылка на файл. Instagram (и фото в TikTok) забирают видео и картинки сами, по https-адресу —
 * загрузки файла напрямую для «входа через Instagram» нет (разведка 17.11.2026).
 *
 * MEDIA_SCP_TARGET — куда скопировать (например сервер:/var/www/oskolki-media/),
 * MEDIA_PUBLIC_URL — откуда он виден снаружи (https://oskolkihaosa.ru/m/).
 * Имя файла — хэш содержимого: ссылку не угадать, повторная выкладка того же файла ничего не копирует.
 *
 * Старше 30 дней — удаляются раз в час (cleanPublic), если папка на этой же машине.
 */

const exec = promisify(execFile);
const done = new Map();

/** Куда класть и откуда видно — из настроек («Сервис → Публичная папка»). Нет — null: картинки в Instagram идут вручную. */
export function publicTarget() {
  const base = setting('MEDIA_PUBLIC_URL'), target = setting('MEDIA_SCP_TARGET');
  return base && target ? { base, target } : null;
}

/* Чистка публичной папки: файлы старше days дней (ссылки из пакетов и для Instagram им уже не нужны). Только если папка — на этой машине. */
export function cleanPublic(days = 30, now = Date.now()) {
  const pt = publicTarget();
  if (!pt || pt.target.includes(':') || !existsSync(pt.target)) return 0;
  let n = 0;
  for (const f of readdirSync(pt.target)) {
    if (!/^[0-9a-f]{24}\.[a-z0-9]+$/.test(f)) continue; // только файлы, которые кладёт publicUrl, — чужое в папке не трогаем
    try {
      const p = path.join(pt.target, f), st = lstatSync(p);
      if (st.isFile() && now - st.mtimeMs > days * 864e5) { unlinkSync(p); n++; }
    } catch { /* файл исчез между чтением папки и проверкой */ }
  }
  if (n) done.clear(); // ссылки на удалённое больше не раздаём
  return n;
}

export async function publicUrl(file) {
  const pt = publicTarget();
  if (!pt) throw notSent('Instagram забирает картинки только по ссылке, а публичной папки нет — выложите вручную («Пакет»)');
  const { base, target } = pt;
  const { mtimeMs, size } = statSync(file);
  const key = `${file}:${mtimeMs}:${size}:${base}`;
  if (done.has(key)) return done.get(key);
  const name = crypto.createHash('sha256').update(key).digest('hex').slice(0, 24) + path.extname(file).toLowerCase();
  try {
    // «сервер:/папка/» — копируем по scp (с ноутбука); просто «/папка/» — сервис сам на сервере, кладём рядом.
    if (target.includes(':')) await exec('scp', ['-q', '-o', 'BatchMode=yes', file, `${target.replace(/\/?$/, '/')}${name}`], { timeout: 10 * 60_000 });
    else { mkdirSync(target, { recursive: true }); copyFileSync(file, path.join(target, name)); }
  } catch (e) { throw notSent(`не удалось выложить файл в публичную папку: ${e.stderr || e.message}`); }
  const url = `${base.replace(/\/?$/, '/')}${name}`;
  // Проверяем, что файл виден снаружи: иначе площадка получит битую ссылку.
  const r = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!r?.ok) throw notSent(`файл выложен, но не открывается по ${url} (${r?.status || 'нет ответа'})`);
  done.set(key, url);
  return url;
}
