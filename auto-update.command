#!/bin/bash
# Mac でダブルクリックすると、main の自動取り込みを登録する。もう一度開くと、入れ直しか停止を選べる。

LABEL="com.useful-subtitle.auto-update"
PLIST="${HOME}/Library/LaunchAgents/${LABEL}.plist"
STATE="${HOME}/Library/Logs/UsefulSubtitle"
DOMAIN="gui/$(id -u)"

cd "$(dirname "$0")" || exit 1

finish() {
  echo
  read -r -p "Enter キーを押すと終了します。" _
  exit "$1"
}

fail() {
  echo
  echo "❌ $1"
  echo "上に出ている表示をコピーして、Claude に貼ってください。"
  finish 1
}

xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

stop() { launchctl bootout "${DOMAIN}/${LABEL}" >/dev/null 2>&1; }

main() {
  local answer cmd branch path i result
  [ "$(uname)" = "Darwin" ] || fail "このファイルは Mac 専用です。"

  if [ -f "$PLIST" ]; then
    echo "自動更新は登録済みです。"
    read -r -p "停止するなら s、入れ直すならそのまま Enter を押してください: " answer
    if [ "$answer" = "s" ]; then
      stop
      rm -f "$PLIST"
      echo "✅ 自動更新を止めました。今後は update.command で更新してください。"
      finish 0
    fi
  fi

  # Finder から開いたときに Homebrew などの場所が PATH に無い場合の備え。
  export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
  for cmd in git node npm; do
    command -v "$cmd" >/dev/null 2>&1 || fail "${cmd} が見つかりません。"
  done
  branch="$(git symbolic-ref --quiet --short HEAD)"
  [ "$branch" = "main" ] || fail "main ではなく ${branch:-ブランチ外} を開いています。先に update.command を実行してください。"

  # 自動実行には今の PATH が引き継がれないので、いま使っている Node.js の場所を書いておく。
  path="$(dirname "$(command -v node)"):$(dirname "$(command -v git)"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
  mkdir -p "$(dirname "$PLIST")" "$STATE" || fail "設定の保存先を作れませんでした。"
  cat > "$PLIST" <<PLIST_END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$(xml "${PWD}/scripts/auto-update.sh")</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$(xml "$path")</string></dict>
  <key>StartInterval</key><integer>300</integer>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$(xml "${STATE}/auto-update.log")</string>
  <key>StandardErrorPath</key><string>$(xml "${STATE}/auto-update.log")</string>
</dict>
</plist>
PLIST_END

  stop
  rm -f "${STATE}/result.txt" "${STATE}/last-failure.txt" "${STATE}/auto-update.log"
  # 停止の完了を待たずに登録すると失敗することがあるので、数回やり直す。
  for i in 1 2 3 4 5; do
    launchctl bootstrap "$DOMAIN" "$PLIST" 2>/dev/null && break
    [ "$i" = 5 ] && fail "自動実行を登録できませんでした。"
    sleep 1
  done

  # 登録しただけで安心しないよう、自動実行の環境で本当に動くかを最初の1回で確かめる。
  echo "登録しました。最初の自動実行の結果を待っています（最大3分）…"
  for ((i = 0; i < 180; i++)); do
    [ -s "${STATE}/result.txt" ] && break
    # スクリプトを開けない場合は結果が出ないので、早めに見切る。
    grep -q "Operation not permitted" "${STATE}/auto-update.log" 2>/dev/null && break
    sleep 1
  done
  result="$(cat "${STATE}/result.txt" 2>/dev/null)"
  case "$result" in
    最新です*)
      echo
      echo "✅ 自動更新が動いています。${result}"
      echo
      echo "今後は PR をマージすると、1分ほどで Mac に取り込まれます。"
      echo "拡張機能は、動画ページと設定画面を閉じている間に自動で切り替わります。"
      echo
      echo "この機能を入れた最初の1回だけ、拡張機能の管理画面で再読み込みしてください。"
      finish 0
      ;;
  esac
  tail -n 20 "${STATE}/auto-update.log" 2>/dev/null
  if grep -q "Operation not permitted" "${STATE}/auto-update.log" 2>/dev/null; then
    fail "Mac の設定により、このフォルダ（${PWD}）を自動実行から開けません。フォルダは移動しないでください（拡張機能の設定が消えます）。"
  fi
  fail "自動実行が成功しませんでした。${result:-結果が出ませんでした。}"
}

main
