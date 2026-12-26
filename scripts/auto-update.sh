#!/bin/bash
# launchd から数分おきに呼ばれ、main が進んでいれば取り込んで dist/ をビルドする（登録は auto-update.command）。
# main 以外のブランチを開いているとき（マージ前の実機確認中など）は何もしない。
# ビルドは完成してから入れ替わるので、失敗しても今の版はそのまま動く。

STATE="${HOME}/Library/Logs/UsefulSubtitle"

# 結果を残す。auto-update.command が最初の実行結果を確かめるために読む。
report() { echo "$1" > "${STATE}/result.txt"; }

notify() {
  osascript -e 'on run argv' -e 'display notification (item 1 of argv) with title "Useful Subtitle"' -e 'end run' "$1" >/dev/null 2>&1
}

# 同じ理由の失敗を数分おきに通知しないよう、内容が変わったときだけ知らせる。
fail() {
  echo "$(date '+%F %T') 失敗: $1"
  report "失敗: $1"
  if [ "$(cat "${STATE}/last-failure.txt" 2>/dev/null)" != "${HEAD_REMOTE} $1" ]; then
    echo "${HEAD_REMOTE} $1" > "${STATE}/last-failure.txt"
    notify "自動更新できませんでした: $1"
  fi
  exit 1
}

# 実行中にこのファイル自体が更新されても影響しないよう、全体を関数に入れて最後に呼ぶ。
main() {
  mkdir -p "$STATE" || exit 1
  HEAD_REMOTE=""
  cd "$(dirname "$0")/.." || fail "フォルダを開けません。"
  export GIT_TERMINAL_PROMPT=0
  local branch built version

  branch="$(git symbolic-ref --quiet --short HEAD)"
  if [ "$branch" != "main" ]; then
    report "休止中: main ではなく ${branch:-ブランチ外} を開いています。"
    exit 0
  fi
  # 圏外やスリープ復帰直後は次の回でやり直す。通知はしない。
  if ! git fetch --quiet origin main; then
    report "失敗: GitHub から最新版を確認できませんでした。"
    exit 1
  fi
  HEAD_REMOTE="$(git rev-parse origin/main)"

  # 手動でビルドすると dist/ ごと印も消えるので、次の回に main の内容で作り直す。
  built="$(cat dist/.built-commit 2>/dev/null)"
  if [ "$built" = "$(git rev-parse HEAD)" ] && git merge-base --is-ancestor origin/main HEAD; then
    report "最新です: $(node -p "JSON.parse(require('fs').readFileSync('dist/manifest.json', 'utf8')).version_name")"
    rm -f "${STATE}/last-failure.txt"
    exit 0
  fi

  echo "$(date '+%F %T') 更新を始めます: ${HEAD_REMOTE}"
  if ! git diff --quiet HEAD; then
    fail "フォルダに保存（コミット）していない変更があります。"
  fi
  [ -n "$built" ] || built="$(git rev-parse HEAD)"
  git merge --ff-only origin/main || fail "最新版を取り込めませんでした。"
  npm ci || fail "部品の準備に失敗しました。"
  npm run build || fail "ビルドに失敗しました。"
  git rev-parse HEAD > dist/.built-commit
  version="$(node -p "JSON.parse(require('fs').readFileSync('dist/manifest.json', 'utf8')).version_name")" ||
    fail "ビルド結果のバージョンを読めませんでした。"

  rm -f "${STATE}/last-failure.txt"
  report "最新です: ${version}"
  echo "$(date '+%F %T') 完了: ${version}"
  if git diff --quiet "$built" HEAD -- native 2>/dev/null; then
    notify "${version} を取り込みました。動画ページを閉じると切り替わります。"
  else
    notify "${version} を取り込みました。Mac 側の接続プログラムも変わったため、再登録が必要です。"
  fi
  exit 0
}

main
