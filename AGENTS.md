# Useful Subtitle

動画の字幕を使って英語を学ぶ Chrome 拡張機能。ブラウザ側は `src/`、Mac 上の Claude Code との接続は `native/` にある。利用者向けの導入手順は `README.md` を参照する。

## クラウドでの確認

Node.js 22 系を使い、リポジトリ直下で次を実行する。

```sh
npm ci
npm run typecheck
npm test
npm run test:native
```

- 字幕の解析・表示・設定の処理と、接続プログラムの単体テストを分けて確認する。テストに本物の API キーや動画サービスへのログインは不要。
- Linux 上の登録テストは Mac の動作を模擬する。実際の Chrome への登録や実サービスとの通信が成功したとは扱わない。
- クラウドで `setup:native` を実行しない。自動テストから実際の翻訳・解説サービスを呼び出さない。

## Mac での確認

拡張本体を変更したら、同じ変更で重複しないよう `manifest.json` と `package.json` の version を一度だけ揃えて更新する。
配布・実機確認用の `npm run build` は Mac に集約する。通し番号の `.build-number` は Git 管理外。日時付き version_name は `dist/manifest.json` にだけ出力する。

- 拡張を再読み込みし、表示されたビルド日時を照合する。動画の視聴中は再読み込みや接続テストを割り込ませない。
- YouTube と Prime Video と Netflix の実際の字幕、単語選択、一時停止、音声を確かめる。
- 自動更新を登録した Mac では、`main` へのマージが1〜2分でそのまま反映される。実機で試したい変更はマージ前に確かめる。
- `native/` の変更は拡張の再読み込みだけでは反映されない。必要な場合は README の手順で再登録する。選択した接続方式を維持し、有料 API への自動切替は行わない。
