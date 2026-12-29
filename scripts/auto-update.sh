#!/bin/bash
# launchd から起動されて動き続け、30秒ごとに main を確かめ、進んでいれば取り込んで dist/ をビルドする
# （登録は auto-update.command）。止まってしまったときは、launchd が5分以内に起動し直す。
# main 以外のブランチを開いているとき（マージ前の実機確認中など）は何もしない。
# ビルドは完成してから入れ替わるので、失敗しても今の版はそのまま動く。

STATE="${HOME}/Library/Logs/UsefulSubtitle"
CHECK_SECONDS="${AUTO_UPDATE_CHECK_SECONDS:-30}"
# 失敗した後は、重いビルドを短い間隔で繰り返さない。
RETRY_SECONDS="${AUTO_UPDATE_RETRY_SECONDS:-300}"

# 結果を残す。auto-update.command が最初の実行結果を確かめるために読む。
report() { echo "$1" > "${STATE}/result.txt"; }

notify() {
  osascript -e 'on run argv' -e 'display notification (item 1 of argv) with title "Useful Subtitle"' -e 'end run' "$1" >/dev/null 2>&1
}

# 同じ理由の失敗を何度も通知しないよう、内容が変わったときだけ知らせる。
fail() {
  echo "$(date '+%F %T') 失敗: $1"
  report "失敗: $1"
  if [ "$(cat "${STATE}/last-failure.txt" 2>/dev/null)" != "${HEAD_REMOTE} $1" ]; then
    echo "${HEAD_REMOTE} $1" > "${STATE}/last-failure.txt"
    notify "自動更新できませんでした: $1"
  fi
  exit 1
}

# 1回分の確認。サブシェルで呼び、exit 1 は失敗、それ以外は正常として扱う。
check_once() {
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
  # update.command が作業中なら譲る。異常終了で印だけ残っていても、プロセスが無ければ無視する。
  if kill -0 "$(cat .git/useful-subtitle-manual 2>/dev/null)" 2>/dev/null; then
    exit 0
  fi
  # 圏外やスリープ復帰直後は、失敗とせず次の回でやり直す。
  if ! git fetch --quiet origin main 2>/dev/null; then
    report "失敗: GitHub から最新版を確認できませんでした。"
    exit 0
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
  git merge --ff-only origin/main || fail "最新版を取り込めませんでした。"
  # 部品の一覧が前回の成功時と同じなら、入れ直しを省いて早く終える。
  if [ -z "$built" ] || [ ! -d node_modules ] || ! git diff --quiet "$built" HEAD -- package-lock.json; then
    npm ci || fail "部品の準備に失敗しました。"
  fi
  npm run build || fail "ビルドに失敗しました。"
  git rev-parse HEAD > dist/.built-commit
  version="$(node -p "JSON.parse(require('fs').readFileSync('dist/manifest.json', 'utf8')).version_name")" ||
    fail "ビルド結果のバージョンを読めませんでした。"

  rm -f "${STATE}/last-failure.txt"
  report "最新です: ${version}"
  echo "$(date '+%F %T') 完了: ${version}"
  if [ -z "$built" ] || git diff --quiet "$built" HEAD -- native; then
    notify "${version} を取り込みました。動画を止めると10秒以内に切り替わります。"
  else
    notify "${version} を取り込みました。Mac 側の接続プログラムも変わったため、再登録が必要です。"
  fi
  exit 0
}

# 実行中にこのファイル自体が更新されても影響しないよう、全体を関数に入れて最後に呼ぶ。
main() {
  local started sleep_for
  started="$(cd "$(dirname "$0")/.." && git rev-parse HEAD)"
  while true; do
    if (check_once); then sleep_for="$CHECK_SECONDS"; else sleep_for="$RETRY_SECONDS"; fi
    # フォルダの中身が進んだら、このファイルも変わっているかもしれないので起動し直す。
    if [ "$(cd "$(dirname "$0")/.." && git rev-parse HEAD)" != "$started" ]; then
      [ "$sleep_for" = "$CHECK_SECONDS" ] || sleep "$sleep_for"
      exec /bin/bash "$0"
    fi
    sleep "$sleep_for"
  done
}

main
