#!/bin/sh
# Отдельный Chrome для Grok и VK Студии (профиль ~/.grok-chrome, порт 9333). Запуск через open -g: окно не выходит вперёд
# (Владислав 11.12: «в фоне, чтобы я не видел»). Флаги — чтобы в фоне, за другими окнами и свёрнутым он работал как на
# переднем плане. Вход в Grok и ВКонтакте сохраняется: в профиле включено «продолжать с того же места».
open -g -n -a "Google Chrome" --args --user-data-dir="$HOME/.grok-chrome" \
  --remote-debugging-port=9333 --remote-debugging-address=127.0.0.1 --no-first-run --no-default-browser-check \
  --window-size=1512,950 --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-background-timer-throttling https://grok.com
# Chrome сам выводит новое окно вперёд — сразу прячем его (как ⌘H): работа идёт в фоне, отрисовку держат флаги выше
for i in 1 2 3 4 5 6 7 8 9 10; do
  pid=$(pgrep -f "user-data-dir=$HOME/.grok-chrome" | head -1); [ -n "$pid" ] && break; sleep 1
done
sleep 2; osascript -e "tell application \"System Events\" to set visible of (first process whose unix id is $pid) to false" >/dev/null 2>&1
