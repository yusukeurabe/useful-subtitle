# 字幕履歴の単語検索 設計

## 目的

右側の字幕履歴パネル（Transcript History）で、特定の単語・語句を含む字幕行を探せるようにする。

## 仕様

### 置き場所
- ヘッダー（タイトル・Delete・Close）の直下に検索バーを 1 行置く。
- 並び: `[🔍 入力欄][件数 2/3][↑][↓][×]`。
- 一致なしは件数欄に `0件`、未入力では件数・↑↓・× を出さない。

### 一致の規則
- 対象は英語の字幕本文（`TranscriptEntry.english`）のみ。和訳（.ja）や差し込みの解説は対象外。
- 大文字小文字を区別しない部分一致（`run` は running・rerun にも当たる）。
- 前後の空白は取り除いて検索する。空文字は検索しない。
- 1 行に複数回現れれば、それぞれを 1 件として数える。

### 表示
- 全行を表示したまま、一致箇所を橙色で塗る（全一致＝薄い橙、選択中の一致＝濃い橙）。ホバー中の単語の薄い黄と見分けられる色にする。
- 塗りは CSS Custom Highlight API（`CSS.highlights` ＋ `::highlight(name)`）で行う。単語 span やホバー処理の DOM は変えない。複数の単語 span にまたがる一致も塗れる。
- API が無い環境（jsdom 等）では塗りを省き、件数・移動だけ動かす。

### 移動
- 入力のたびに一致を計算し直し、**最も新しい（リストの一番下の）一致**を選んでスクロールする。
- ↓ ボタン / Enter で次、↑ ボタン / Shift+Enter で前。端では反対の端へ回る。
- × ボタン / Esc で検索語を消して塗りを外す（Esc は単語ポップアップが開いていればそちらを閉じる既存動作も残る）。
- 一致へスクロールしたら追従スクロール（`following`）を止める。再生中の行へは既存の「Now playing」ボタンで戻る。
- 選択中の一致は `block: 'center'` で見える位置へスクロールする。

### 字幕の増減
- 検索中に行が追加・英文更新されたら一致を計算し直し、件数と塗りを更新する。このとき選択中の一致は同じ行・同じ位置を保ち、スクロールはしない。保てなければ近い番号を選ぶ。
- 履歴の全消去（`clear()`）では検索語は残し、一致を 0 件にする。

### キー入力の遮断
- 入力欄の keydown / keyup / keypress は `stopPropagation` し、YouTube・Prime のショートカット（スペース・k・f・矢印など）が反応しないようにする。Chrome 実機で確かめる。

## 構成
- `src/content/transcriptSearch.ts`（新規）: 純粋関数 `findMatches(texts: string[], query: string): { row: number; start: number; end: number }[]`、および次・前の番号を求める `stepMatch(index, count, dir)`。
- `src/content/transcriptPanel.ts`: 検索バーの DOM・CSS、一致の再計算、Highlight の付け替え、移動時のスクロールと追従停止。
- テキスト位置から Range への変換は、`.en` 内のテキストノードを順にたどってオフセットを割り当てる。

## テスト
- `findMatches`: 大文字小文字・部分一致・1 行複数件・空白のみ・一致なし。
- `stepMatch`: 端の折り返し、件数 0。
- パネル（jsdom）: 入力で件数表示が `n/m` になる、Enter/Shift+Enter で番号が動く、× で消える、検索中の append で件数が増える、入力欄の keydown が document まで伝わらない。

## バージョン
- 新機能なので 0.21.1 → 0.22.0（manifest.json・package.json）。
