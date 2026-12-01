#!/bin/sh
# Отдельный Chrome для Grok (профиль ~/.grok-chrome, порт 9333). Флаги — чтобы в фоне, за другими окнами
# и свёрнутым он работал как на переднем плане: окно не нужно выводить вперёд.
exec "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --user-data-dir="$HOME/.grok-chrome" \
  --remote-debugging-port=9333 --remote-debugging-address=127.0.0.1 --no-first-run --no-default-browser-check \
  --window-size=1512,950 --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-background-timer-throttling https://grok.com 2>/dev/null
