#!/bin/bash
# Mac でダブルクリックすると、最新版（main）を取り込んで dist/ をビルドする。
# 途中で失敗したらそこで止まる。未保存の変更は消さない。

cd "$(dirname "$0")" || exit 1

MANUAL_MARK=".git/useful-subtitle-manual"

finish() {
  rm -f "$MANUAL_MARK"
  echo
  read -r -p "Enter キーを押すと終了します。" _
  exit "$1"
}

fail() {
  echo
  echo "❌ 更新できませんでした: $1"
  echo "上に出ている表示をコピーして、Claude に貼ってください。"
  finish 1
}

# 実行中に git pull でこのファイル自体が書き換わっても影響しないよう、全体を関数に入れて最後に呼ぶ。
main() {
  # Finder から開いたときに Homebrew などの場所が PATH に無い場合の備え。
  export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
  local cmd before version
  for cmd in git node npm; do
    command -v "$cmd" >/dev/null 2>&1 || fail "${cmd} が見つかりません。"
  done

  echo "更新するフォルダ: ${PWD}"
  if ! git diff --quiet || ! git diff --cached --quiet; then
    git status --short
    fail "このフォルダに、保存（コミット）していない変更があります。"
  fi

  before="$(git rev-parse HEAD)" || fail "Git のフォルダではありません。"
  # 自動更新が同時にビルドしてぶつからないよう、作業中の印を置く。
  trap 'rm -f "$MANUAL_MARK"' EXIT
  echo "$$" > "$MANUAL_MARK"

  echo
  echo "▶ 1/3 最新版を取り込んでいます…"
  git switch main || fail "main に切り替えられませんでした。"
  git pull --ff-only origin main || fail "最新版を取り込めませんでした。"

  echo
  echo "▶ 2/3 必要な部品を準備しています…"
  npm ci || fail "部品の準備に失敗しました。"

  echo
  echo "▶ 3/3 ビルドしています…"
  npm run build || fail "ビルドに失敗しました。"

  git rev-parse HEAD > dist/.built-commit # 自動更新が同じ内容を作り直さないように
  version="$(node -p "JSON.parse(require('fs').readFileSync('dist/manifest.json', 'utf8')).version_name")" ||
    fail "ビルド結果のバージョンを読めませんでした。"

  echo
  echo "✅ ビルドできました: ${version}"
  echo
  echo "残りの手順:"
  echo "  1. chrome://extensions（Brave は brave://extensions）で、この拡張機能を再読み込みする"
  echo "  2. 上と同じバージョンが表示されることを確かめる"
  echo "  3. 動画のページも再読み込みする"
  echo
  echo "バージョンが変わらないときは、「詳細」の「ソース」が次のフォルダか確かめてください:"
  echo "  ${PWD}/dist"
  if ! git diff --quiet "$before" HEAD -- native; then
    echo
    echo "⚠️ Mac 側の接続プログラム（native/）も変わっています。README の手順で再登録してください。"
  fi
  finish 0
}

main
