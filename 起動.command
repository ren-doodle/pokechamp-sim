#!/bin/bash
# ダブルクリックでシミュレーターを開く（終了はこのウィンドウを閉じる）
cd "$(dirname "$0")"
PORT=8765
if ! lsof -i :$PORT >/dev/null 2>&1; then
  python3 scripts/serve.py $PORT >/dev/null 2>&1 &
  sleep 1
fi
open "http://localhost:$PORT/"
echo "ポケチャン対戦シミュを開きました: http://localhost:$PORT/"
echo "このウィンドウを閉じても、ブラウザのタブはしばらく使えます。"
wait
