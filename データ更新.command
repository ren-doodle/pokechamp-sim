#!/bin/bash
# 手動で使用率データを更新する
cd "$(dirname "$0")"
python3 scripts/update_data.py
echo "完了。ブラウザを再読み込みしてください。"
read -n 1 -s -r -p "何かキーを押すと閉じます"
