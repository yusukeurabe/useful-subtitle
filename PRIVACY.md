# Useful Subtitle プライバシーポリシー

最終更新日: 2026年12月29日

Useful Subtitle は、Prime Video・YouTube・Netflix の英語字幕を翻訳・解説する Chrome 拡張機能です。翻訳・解説・発音のために必要な情報だけを扱います。

## 扱う情報と送り先

設定画面の「データの送信」に同意するまで、次の情報を外部へ送りません。

| 情報 | 使う目的 | 送り先 |
|---|---|---|
| 再生中に表示された字幕、選んだ単語・語句、その前後の字幕、質問欄に書いた質問と続きのやり取り | 翻訳・解説・質問への回答 | Anthropic（Claude） |
| Anthropic の API キー（API 方式のみ） | Anthropic での認証 | Anthropic |
| 調べる単語 | 発音・品詞・定義の取得 | Cambridge Dictionary、dictionaryapi.dev |

- 「字幕一文の日本語訳も併記」が ON の間は、表示された字幕を、その前後の字幕と一緒に自動で送ります。
- Claude サブスク方式では、利用者が自分の Mac に登録した接続プログラムと Claude Code を経由して Anthropic へ送ります。
- YouTube の自動字幕では、プレイヤーが読み込んだ字幕データを、同じ URL で YouTube からもう一度読み込みます。
- 発音の音声は、Cambridge Dictionary、dictionaryapi.dev、Google（gstatic.com）から読み込みます。
- どの送り先にも、通信に伴って IP アドレスなどが伝わります。送り先での扱いは、各サービスの規約とプライバシーポリシーに従います。
- 開発者のサーバーはなく、開発者がこれらの情報を受け取ることはありません。

## 保存する情報

設定、API キー、翻訳・解説の結果（元の字幕や語句を含む）、画面上のボタンの位置、Cambridge の辞書を最後に読めなかった日時と理由を、このブラウザ内（`chrome.storage.local`）に保存します。暗号化はしていません。拡張機能を削除すると消えます。字幕の履歴と、質問欄のやり取りは、ページを開いている間だけ保持し、保存しません。

## しないこと

- 情報の販売、広告への利用、信用力の判断や融資のための利用
- 上の目的以外での第三者への提供
- 閲覧履歴の収集

## 同意の取り消し

設定画面の「データの送信」のチェックを外すと、新しい送信を止められます。

## Limited Use

The use of information received from Google APIs will adhere to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## 変更と問い合わせ

扱う情報が変わるときは、このページと設定画面の説明を更新します。問い合わせは [GitHub Issues](https://github.com/yusukeurabe/useful-subtitle/issues) へお願いします（公開されるため、API キーや個人情報は書かないでください）。
