# Useful Subtitle — Prime Video・YouTube・Netflix 英語学習字幕

Amazon Prime Video・YouTube・Netflix の字幕の **単語・フレーズ・イディオム** をクリックすると、**Claude（Anthropic）が文脈に沿った日本語解説** をその場で表示する Chrome 拡張機能です。

> 個人用の英語学習ツール（非公式。Amazon / Google / Netflix / Anthropic とは無関係）。

## 主な機能

- 字幕の単語クリック → 意味をポップアップ表示（日本語）
- フレーズ／イディオムはドラッグで範囲選択 → 解説
- クリックで動画を自動一時停止
- 字幕一文の日本語訳を併記（デュアル字幕）
- 右側の字幕履歴: 単語をクリックすると意味をポップアップ表示（カーソルを乗せただけでは出ない）。動画は止まったままになり、カーソルが外れてもポップアップは残る。再生すると閉じる（`×` / Esc / リストの外側クリックでも閉じる）。行の単語以外の場所にカーソルを置くと、その字幕の和訳＋解説を行の下に表示（読み込み中に行からカーソルを離すと読み込みを中止）
- 字幕の文章への質問: 解説ポップアップ（字幕・字幕履歴のどちらも）の下端か、字幕の下の「Ask」ボタン、字幕履歴の行の解説の下に書くと、その場で Claude が答える（続けて質問も可能。やり取りは保存しない）
- 字幕・字幕履歴にカーソルを乗せている間は一時停止（設定で切り替え）

## 仕組み

- Prime Video（`.atvwebplayersdk-captions-text`）、YouTube の標準プレイヤー（`#movie_player` 内の `.ytp-caption-segment`）、Netflix（`.player-timedtext-text-container`）が描画する字幕テキストを `MutationObserver` で読み取り、クリック可能なカスタム字幕に置き換え
- Netflix の再生位置の移動・再生・停止は、ページ側で動く `src/netflixPage/` から Netflix 自身のプレイヤーに頼む（`<video>` の再生位置を直接書き換えると再生エラーになるため）
- 解説・翻訳は設定した接続方式を使用。既定は Anthropic Messages API、任意でこの Mac の Claude Code を使う Claude サブスク方式に切り替え可能
- 既定モデルは Claude Haiku 5.5 / `claude-haiku-5-5`。利用できない場合もモデル・接続方式を自動で切り替えません
- API キーは `chrome.storage.local` に保持。サブスク方式ではキーを接続プログラムに渡しません

## セットアップ

```bash
npm install
npm run build      # esbuild → dist/
```

1. Chrome の `chrome://extensions` → デベロッパーモード ON
2. 「パッケージ化されていない拡張機能を読み込む」→ `dist/` を選択
3. ツールバーのアイコンから設定を開き、「データの送信」の内容を読んで同意し、接続方式を選択（同意するまで外部へ何も送りません）。API 方式は Anthropic API キー（<https://console.anthropic.com> で取得）を入力 →「接続テスト」。サブスク方式は以下の登録を行います。

### 自動更新（Mac）

`auto-update.command` を一度ダブルクリックすると、Mac の起動中は30秒ごとに `main` を確認し、新しくなっていれば取り込んでビルドします。登録後、最初の1回だけ拡張機能の管理画面で再読み込みしてください。

- 拡張機能は30秒ごとと、動画を止めて操作をやめたとき、タブを閉じたときに新しいビルドを確かめ、動画を再生していない間に自動で切り替わります。再生中はアイコンに `NEW` と出して待ちます。
- 開いている動画ページは、切り替え後に自動で再読み込みします（字幕リストは消え、再生位置が戻ることがあります）。止まっていた動画は、再読み込みの後も止まったままにします。裏にあるタブはすぐ、画面に出ているタブは再生も操作もない状態が5秒続いてから対象になり、10秒以内に切り替わります。
- 解説や質問の答えを開いている間と、字幕や字幕リストにカーソルを乗せている間は、操作がなくなってから3分待ちます。質問の書きかけ・答え待ちの間は切り替えません。
- 設定画面の「今すぐ切り替える」でも切り替えられます。
- `main` に入った変更は、確認なしで反映されます。試したい変更は、マージ前にそのブランチを開いて確かめてください（`main` 以外を開いている間、自動更新は休みます）。
- 失敗したときは Mac の通知で知らせ、今の版をそのまま残し、5分後にやり直します。記録は `~/Library/Logs/UsefulSubtitle/auto-update.log` です。
- `native/` の変更は自動では反映されません。通知が出たら接続プログラムを再登録してください。
- 止めるときは、もう一度 `auto-update.command` を開いて `s` を入力します。
- このフォルダは移動しないでください。拡張機能の ID が変わり、設定が引き継がれなくなります。

### 手動での更新（Mac）

このフォルダの `update.command` を Finder でダブルクリックすると、最新版（`main`）の取り込みからビルドまでを行います。`✅ ビルドできました` と出たら、拡張機能の管理画面でこの拡張機能を再読み込みし、同じバージョンが表示されることを確かめてください。保存していない変更があるときは、何も変えずに止まります。

既存利用者は更新後に拡張機能を再読み込みしてください。保存済みの旧既定モデル（`claude-haiku-4-5-20251001` / `claude-haiku-4-5`）は次回の設定読み込み時に Haiku 5.5 へ自動移行します。API キー・その他の設定・カスタムモデルは維持します。

## Claude Pro の利用枠で接続する（macOS / Brave・Chrome）

1. Node.js と公式 Claude Code をインストールし、Claude Code で利用する **Claude Pro のアカウント** にログインします。API キーによる CLI 認証では動きません。CLI の `subscriptionType` 表示だけで契約や課金設定を判断せず、Claude アカウント側も確認してください。
2. 拡張の設定画面で「Claude サブスク（この Mac の Claude Code）」を選択。表示された拡張機能 ID とコマンドを使います。API キー・モデル・各スイッチの保存値は保持します。
3. useful-subtitle のフォルダ（`package.json` がある場所）をターミナルで開き、設定画面からコピーしたコマンドを実行します。以下の `EXTENSION_ID` は設定画面の値に置き換えます。

```bash
npm run setup:native -- --browser brave --extension-id EXTENSION_ID --dry-run
npm run setup:native -- --browser brave --extension-id EXTENSION_ID
```

Chrome は `--browser chrome` にします。Claude Code が PATH にない場合は `--claude-path /absolute/path/to/claude` を追加できます。`--dry-run` は変更せず登録先を表示します。

4. 拡張機能を再読み込みし、設定画面の「接続テスト」を実行します。動画タブも再読み込みしてください。普段はターミナルや開発サーバーを起動しておく必要はありません。

Native Messaging の名前は `com.useful_subtitle.claude`。登録先は Brave が `~/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts/com.useful_subtitle.claude.json`、Chrome が `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.useful_subtitle.claude.json` です。登録 JSON の `allowed_origins` は指定した拡張 ID のみ、`path` はアプリ専用の `launch.sh` を指します。

接続プログラムは `~/Library/Application Support/UsefulSubtitle/` 配下の `runtime/` にコピーされ、ブラウザ別の `brave/` または `chrome/` に `launch.sh` と `config.json` が保存されます。設定には Node.js・Claude Code の絶対パスを記録します。CLI のパス変更時や `native/` 更新時はセットアップを再実行してください。拡張の再読み込みだけでは、コピー済みの接続プログラムは更新されません。他のホスト登録やブラウザの Preferences は変更しません。

解除は登録時と同じブラウザ・IDを指定します。

```bash
npm run setup:native -- --browser brave --extension-id EXTENSION_ID --uninstall
```

このブラウザの登録 JSON、`launch.sh`、`config.json` を削除します。共有 `runtime/`、作業用ディレクトリとロックは残します。他ブラウザで利用中の場合もあるため、共有ファイルを自動では削除しません。

### CLI の要件と処理の境界

接続プログラムは `claude -p` のほか、`--safe-mode`、`--setting-sources`、`--settings`、`--tools`、`--disallowedTools`、`--strict-mcp-config`、`--mcp-config`、`--disable-slash-commands`、`--no-chrome`、`--no-session-persistence`、`--output-format json`、`--max-turns`、`--effort low`、`--model`、`--system-prompt` と `auth status --json` に対応する Claude Code を必要とします。未対応の場合は CLI を更新して再登録してください。隔離機能を外して実行するフォールバックはありません。

ツール・MCP・hooks・外部設定を無効化した専用作業ディレクトリで実行し、CLI セッションに字幕を保存しません。思考を無効化せず、低 effort を使用します。CLI に渡す出力トークン数の上限は最低 1024 に設定しますが、毎回 1024 トークン以上を使うという意味ではありません。接続プログラムはローカルですが、推論のため字幕・選択語句・文脈を Claude のサーバーに送信します。API への自動切り替えはありません。

接続中の CLI はアプリ全体で1件。タブごとに最新の未処理翻訳だけを残し、操作による解説・接続テストを優先します。待機は翻訳8タブ・操作8件まで。拡張側は55秒でタイムアウトし、30秒の無処理後に切断します。接続プログラム側にも45秒の要求タイムアウトと60秒の無処理終了があります。

### 接続できない場合

- **登録エラー**: 設定画面の拡張 ID・ブラウザを確認して再登録し、拡張を再読み込みします。Node.js / Claude Code のパス変更後も再登録が必要です。
- **認証エラー**: 解説ポップアップの「ブラウザでログイン」を押すと Claude のログイン画面が開きます（ログインの完了を最大 4 分待ちます）。許可したときにポップアップが開いたままなら、自動で解説を取り直します。閉じていた場合は単語をもう一度クリックしてください。ターミナルで `claude auth login --claudeai` を実行しても同じです。API 認証からサブスクに無断で切り替えることはありません。
- **利用上限・通信エラー**: 自動の再接続を60秒停止します。認証・セットアップ・不明な CLI エラーでも同様に連続起動を抑えます。設定画面の「接続テスト」からは明示的に再確認できます。
- **モデルエラー**: 指定モデルが契約で利用できるか確認します。別のモデルへの変更はユーザーが設定画面で行います。
- **処理中が続く**: まず Useful Subtitle の要求と、このアプリが起動した Claude プロセスがすべて終了したことを確認します。それでもロックが残る場合だけ `~/Library/Application Support/UsefulSubtitle/locks/` の内容を手動で削除します。無関係の Claude プロセスは停止しないでください。永続ロックは再起動だけでは必ずしも消えません。

実際の Pro アカウントによる推論速度、Brave からの接続テスト・動画操作は実環境での確認が必要です。自動テストはモックで境界・キュー・設定を検証するもので、リアルタイム性能の保証ではありません。

## 使い方

1. Prime Video または YouTube の通常の動画ページ（`/watch?v=...`）、Netflix の再生画面で再生し、**英語字幕を ON**
2. YouTube では Language Reactor など他の字幕拡張を OFF にする（表示の重複・字幕取得の競合を防ぐ）
3. 単語クリック／フレーズをドラッグ選択 → 解説ポップアップ（`×` / Esc / 外側クリックで閉じる）

## 費用の目安

- API 方式は選択モデル・送受信トークン数・回数に応じた従量課金です。
- サブスク方式は Claude / Claude Code と契約の利用枠を共有し、無制限ではありません。**月額内で使うには Claude アカウントの「追加使用」を OFF にしてください。** 追加使用が有効なら上限後の課金が発生する可能性があり、この拡張だけで固定費を保証できません。
- CLI 起動の待ち時間が加わるため、全行のリアルタイム和訳は保証しません。
- デュアル字幕を OFF にすると、新しい自動翻訳の送信を停止します。表示への反映や ON に戻した後の再開には、開いている動画タブの再読み込みが必要な場合があります。明示的な接続テストは OFF の状態でも使えます。
- キャッシュに残っている同一リクエストは AI を呼び出しません（方式・モデル・言語ごとに別のキャッシュになります）。

## 開発

```bash
npm test           # ユニットテスト（vitest）
npm run typecheck  # tsc --noEmit
npm run build      # esbuild → dist/
npm run build:store # Chrome ウェブストア提出用の zip（docs/store/README.md）
```

主要ロジック（プロンプト生成・設定・キャッシュ・API クライアント・メッセージ処理・字幕抽出・トークナイズ）は TDD で実装。DOM/UI 層は実機での動作確認を前提とする。

## 注意・既知の制約

- 扱う情報と送り先は [プライバシーポリシー](./PRIVACY.md) を参照
- YouTube はデスクトップ版 `www.youtube.com` / `youtube.com` の通常動画が対象です。ホームからのページ内遷移にも対応します。Shorts・埋め込み・モバイル版は対象外です。
- 画面に現れた標準字幕だけを読みます。字幕のない動画、未再生部分の先読み、音声認識には対応しません。
- Netflix は `www.netflix.com` の再生画面（`/watch/...`）が対象です。画像で描かれる字幕は読めません。別の話・作品へ移ると履歴をリセットします。再生位置の移動は公開されていない Netflix の機能を使うため、Netflix の更新で動かなくなる可能性があります。
- YouTube の広告中は取得・翻訳送信・履歴記録を止めます。同じ動画の広告や尺の変化では履歴を消さず、別の動画 ID へ移ると履歴をリセットします。
- YouTube の自動字幕（話すたびに1語ずつ増える字幕）は、プレイヤーが読み込んだ字幕データを YouTube からもう一度読み、Netflix や Prime Video のように最大84文字ほどのかたまりに区切って、話し始めに全文を表示します。ライブ配信など字幕データを読めない場合は1語ずつの表示になり、履歴に途中の断片や重なる文章が残ることがあります。
- YouTube では、翻訳送信は350ミリ秒まとめます（更新が続く場合は最大1.5秒待機）。途中の履歴には訳が付かない場合があります。API 応答時間も加わるため、更新が速い箇所では現在の字幕の訳が間に合わないことがあります。

- Amazon / YouTube / Netflix のプレイヤー更新で字幕セレクタが変わると動作しなくなる可能性があります（`src/shared/selectors.ts` のフォールバックで吸収を試みます）
- 字幕がオフだと読み取れません（再生側で英語字幕を ON にしてください）
- 字幕テキスト・選択語句は解説のため選択した方式で Claude に送信されます

## ライセンス

[MIT License](./LICENSE) — © 2026 Yusuke Urabe
