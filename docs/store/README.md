# Chrome ウェブストアへの提出

提出用ファイルは `npm run build:store` で作る（`useful-subtitle-<version>.zip`）。通常の `npm run build` の `dist/` は提出しない（ビルド番号とソースマップが付くため）。提出のたびに `manifest.json` の version を前回より上げる。

## 初回の手順

1. このフォルダと `PRIVACY.md` を `main` に反映する（プライバシーポリシーの URL を有効にするため）。
2. 提出に使う Google アカウントで2段階認証を ON にし、[デベロッパー ダッシュボード](https://chrome.google.com/webstore/devconsole)で登録料を払う。登録したメールアドレスは後から変えられない。
3. 「アカウント」で公開者名を入れ、連絡先メールを確認する。どちらもストアに表示されうる。限定公開にするなら、信頼できるテスターに自分の Google アカウントを加える。
4. 新しいアイテムとして zip をアップロードし、下の内容を入力する。
5. 公開範囲を選び、審査に出す。

### 公開範囲

- **限定公開（非公開 / Private）**: 指定した Google アカウントだけが入れられる。自分専用ならこれ。
- **リンクを知っている人だけ（Unlisted）**: 検索には出ないが、URL を知っていれば誰でも入れられる。
- どちらも公開と同じ審査がある。

## ストアの掲載情報

- 名前・概要: `manifest.json` から自動で入る
- カテゴリ: 教育（Education）　言語: 日本語
- アイコン: `icon-128.png`　スクリーンショット: `screenshot-1.png`、`screenshot-2.png`（字幕と映像は見本用に作ったもの）

説明:

```
Prime Video・YouTube・Netflix の英語字幕で、英語を学ぶための拡張機能です。

・字幕の単語をクリック、またはフレーズをドラッグすると、Claude が意味を日本語で解説します
・字幕の下に日本語訳を表示します（OFF にできます）
・単語の発音記号と音声を確認できます
・画面右側の字幕リストから、見返したい場面へ戻れます

【必要なもの】
Anthropic の API キー（従量課金）、または Mac にインストールした Claude Code と対応する Claude の契約が必要です。Claude の利用料は利用者の負担です。

【データの送信】
翻訳・解説・発音のため、表示された字幕と選んだ語句、質問欄に書いた質問を Anthropic へ、調べる単語を Cambridge Dictionary と dictionaryapi.dev へ送ります。設定画面で同意するまで送信しません。開発者のサーバーには送りません。

Amazon、YouTube、Netflix、Anthropic、Cambridge University Press とは関係のない、個人が開発した拡張機能です。
```

## プライバシーへの取り組み

単一用途:

```
Prime Video・YouTube・Netflix に表示された英語字幕を、英語学習のために翻訳・解説する。
```

権限が必要な理由:

| 項目 | 入力する文 |
|---|---|
| storage | 設定、利用者の API キー、翻訳・解説の結果をブラウザ内に保存するため。 |
| offscreen | 動画ページの制限を受けずに、単語の発音音声を再生するため。 |
| nativeMessaging | 利用者が「Claude サブスク」方式を選んだときだけ、利用者自身が Mac に登録した接続プログラムを通じて Claude Code に翻訳・解説を依頼するため。API 方式では使わない。 |
| ホスト権限 | 対象の動画ページ（Prime Video・YouTube・Netflix）で字幕を読み取り、翻訳と操作部品を表示するため。api.anthropic.com は翻訳・解説、dictionary.cambridge.org と api.dictionaryapi.dev は発音・品詞・定義の取得に使う。 |

- リモートコード: **使用していない**（外部から受け取るのは文章・辞書データ・音声だけで、コードは実行しない）
- 収集するデータ: **認証情報**（API キー）と **ウェブサイトのコンテンツ**（字幕）にチェック
- データの使用に関する認定: 3項目すべてにチェック（販売しない／単一用途以外に使わない／信用力の判断に使わない）
- プライバシーポリシー: `https://github.com/yusukeurabe/useful-subtitle/blob/main/PRIVACY.md`

審査担当者向けのメモ（入力欄があれば）:

```
The extension needs the user's own Anthropic API key (or a locally registered native host for Claude Code). Open the options page, check the data transmission consent, enter an API key, then play a YouTube video with English captions and click a word in the caption. No data is sent before consent.
```

## 審査で問題になりうる点

- Cambridge Dictionary は公式 API ではなく、通常の辞書ページを読み取っている。先方の利用規約に触れる可能性があり、指摘されたら外す必要がある。
- 名前に「Prime Video」「YouTube」「Netflix」を含む。公式と誤解されると指摘されたら、名前から外して説明文だけに書く。

## ストア版への切り替え（Claude サブスク方式を使っている場合）

ストア版は拡張機能の ID が変わる。設定は引き継がれず、接続プログラムの登録もやり直す。元のフォルダは、ここまで済ませてから削除する。

1. 今の拡張機能の設定画面で、ID を控える。
2. ストア版を入れ、設定画面で同意と接続方式を設定し、新しい ID を控える。
3. Mac のリポジトリのフォルダで、古い登録を解除して新しく登録する（Brave は `--browser brave`）。

   ```bash
   npm run setup:native -- --browser chrome --extension-id 古いID --uninstall
   ```

   ```bash
   npm run setup:native -- --browser chrome --extension-id 新しいID
   ```

4. 古い拡張機能を OFF にし、ストア版の接続テストと実際の動画で確かめる。
5. 問題がなければ、古い拡張機能とフォルダを削除する。

`native/` を変更した更新では、接続プログラムの再登録に再びフォルダが必要になる。
