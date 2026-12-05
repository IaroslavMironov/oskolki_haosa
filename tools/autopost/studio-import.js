// Снимок VK Студии (от tools/vk-studio.js) из stdin → база Глашатая. Запуск — на сервере, с его настройками.
import { saveStudio } from './analytics.js';

let raw = '';
for await (const c of process.stdin) raw += c;
saveStudio(JSON.parse(raw));
console.log('VK Студия: снимок сохранён');
