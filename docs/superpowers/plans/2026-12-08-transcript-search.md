# 字幕履歴の単語検索 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 字幕履歴パネル（Transcript History）のヘッダー直下に検索バーを置き、英語字幕の部分一致を全行表示のまま色付けし、↑↓/Enter で一致間を移動できるようにする。

**Architecture:** 一致の計算は新規の純粋モジュール `src/content/transcriptSearch.ts`。パネル側（`src/content/transcriptPanel.ts`）は検索バーの DOM・CSS、一致の再計算、CSS Custom Highlight API による塗り、移動時のスクロールと追従停止を持つ。単語 span の DOM は変えない。

**Tech Stack:** TypeScript, Chrome MV3 content script (Shadow DOM), vitest + jsdom.

## Global Constraints

- 検索対象は英語字幕（各行の `.en` の textContent）のみ。和訳・解説は対象外。
- 大文字小文字を区別しない部分一致。前後の空白は除く。空なら検索しない。
- 入力のたびに「最も新しい（リストの一番下の）一致」を選んでスクロールする。
- 一致へスクロールしたら `following = false`（追従停止）。
- 入力欄の keydown / keyup / keypress は `stopPropagation`（サイトのショートカット遮断）。
- `CSS.highlights` が無い環境では塗りを省き、件数・移動だけ動かす。
- バージョン 0.21.1 → 0.22.0（manifest.json と package.json の両方）。
- UI 文言は既存ヘッダーに合わせ英語（placeholder `Search subtitles`）、件数は `2/3`、一致なしは `0件`。

---

### Task 1: 一致計算の純粋関数

**Files:**
- Create: `src/content/transcriptSearch.ts`
- Test: `tests/transcriptSearch.test.ts`

**Interfaces:**
- Produces:
  - `export interface SearchMatch { row: number; start: number; end: number }`
  - `export function findMatches(texts: readonly string[], query: string): SearchMatch[]`
  - `export function stepMatch(index: number, count: number, dir: 1 | -1): number`

- [ ] **Step 1: 失敗するテストを書く** — `tests/transcriptSearch.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { findMatches, stepMatch } from '../src/content/transcriptSearch';

describe('findMatches', () => {
  it('大文字小文字を区別せず部分一致で、行と位置を返す', () => {
    expect(findMatches(['I Run fast', 'nothing', 'rerun it'], 'run')).toEqual([
      { row: 0, start: 2, end: 5 },
      { row: 2, start: 2, end: 5 },
    ]);
  });
  it('1 行に複数あればそれぞれ数える（重ならない）', () => {
    expect(findMatches(['aaaa'], 'aa')).toEqual([
      { row: 0, start: 0, end: 2 },
      { row: 0, start: 2, end: 4 },
    ]);
  });
  it('前後の空白を除き、空なら何も返さない', () => {
    expect(findMatches(['look up there'], '  look up ')).toEqual([{ row: 0, start: 0, end: 7 }]);
    expect(findMatches(['abc'], '   ')).toEqual([]);
  });
  it('一致なしは空配列', () => {
    expect(findMatches(['abc'], 'xyz')).toEqual([]);
  });
});

describe('stepMatch', () => {
  it('次・前へ進み、端では反対の端へ回る', () => {
    expect(stepMatch(0, 3, 1)).toBe(1);
    expect(stepMatch(2, 3, 1)).toBe(0);
    expect(stepMatch(0, 3, -1)).toBe(2);
  });
  it('未選択(-1)からは次＝先頭、前＝末尾。0 件は -1', () => {
    expect(stepMatch(-1, 3, 1)).toBe(0);
    expect(stepMatch(-1, 3, -1)).toBe(2);
    expect(stepMatch(0, 0, 1)).toBe(-1);
  });
});
```

- [ ] **Step 2: 失敗を確認** — `npx vitest run tests/transcriptSearch.test.ts` → モジュールが無いので FAIL。

- [ ] **Step 3: 実装** — `src/content/transcriptSearch.ts`

```ts
/** 字幕履歴の検索。1 件の一致（行番号と、その行の英文内の位置 [start, end)）。 */
export interface SearchMatch {
  row: number;
  start: number;
  end: number;
}

/**
 * 小文字化しても文字数（UTF-16 の長さ）が変わらないように 1 文字ずつ小文字化する。
 * 長さが変わる文字（İ など）はそのまま残し、元の文字列と位置がずれないようにする。
 */
function lowerSameLength(text: string): string {
  let out = '';
  for (const c of text.split('')) {
    const l = c.toLowerCase();
    out += l.length === 1 ? l : c;
  }
  return out;
}

/** 各行の英文から、検索語の大文字小文字を区別しない部分一致を上の行から順に返す。 */
export function findMatches(texts: readonly string[], query: string): SearchMatch[] {
  const q = lowerSameLength(query.trim());
  if (!q) return [];
  const out: SearchMatch[] = [];
  texts.forEach((text, row) => {
    const lower = lowerSameLength(text);
    let i = lower.indexOf(q);
    while (i !== -1) {
      out.push({ row, start: i, end: i + q.length });
      i = lower.indexOf(q, i + q.length);
    }
  });
  return out;
}

/** 一致の番号を dir 方向へ 1 つ進める（端では反対の端へ回る）。未選択(-1)は次＝先頭・前＝末尾。0 件は -1。 */
export function stepMatch(index: number, count: number, dir: 1 | -1): number {
  if (count <= 0) return -1;
  if (index < 0 || index >= count) return dir === 1 ? 0 : count - 1;
  return (index + dir + count) % count;
}
```

- [ ] **Step 4: 通過を確認** — `npx vitest run tests/transcriptSearch.test.ts` → PASS。

- [ ] **Step 5: コミット**

```bash
git add src/content/transcriptSearch.ts tests/transcriptSearch.test.ts
git commit -m "feat: 字幕履歴の検索で使う一致計算の関数を追加"
```

---

### Task 2: パネルに検索バーを組み込む＋バージョン 0.22.0

**Files:**
- Modify: `src/content/icons.ts`（検索・上下矢印アイコンを追加）
- Modify: `src/content/transcriptPanel.ts`（CSS・DOM・検索処理）
- Modify: `manifest.json`, `package.json`（version を `0.22.0`）
- Test: `tests/transcriptPanel.test.ts`（末尾に describe を追加）

**Interfaces:**
- Consumes: `findMatches`, `stepMatch`, `SearchMatch`（Task 1）
- Produces: パネル内の DOM クラス `.search`、`.search input`、`.search .count`、`.search .prev`、`.search .next`、`.search .clear-search`。公開インターフェース `TranscriptPanel` は変えない。

- [ ] **Step 1: アイコンを追加** — `src/content/icons.ts` の `createListIcon` の後へ

```ts
/** 字幕履歴の検索欄用の虫眼鏡アイコン（線画 SVG）。 */
export function createSearchIcon(size = 14): SVGSVGElement {
  return createLineIcon(size, ['M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z', 'M15.5 15.5L20 20']);
}

/** 検索の「前の一致」ボタン用の上向き山形アイコン。 */
export function createChevronUpIcon(size = 14): SVGSVGElement {
  return createLineIcon(size, ['M6 15l6-6l6 6']);
}

/** 検索の「次の一致」ボタン用の下向き山形アイコン。 */
export function createChevronDownIcon(size = 14): SVGSVGElement {
  return createLineIcon(size, ['M6 9l6 6l6-6']);
}
```

- [ ] **Step 2: 失敗するテストを書く** — `tests/transcriptPanel.test.ts` の末尾に追加

```ts
describe('字幕履歴の検索', () => {
  let panel: TranscriptPanel | null = null;
  afterEach(() => { panel?.destroy(); panel = null; });

  function sh(): ShadowRoot { return document.getElementById(HOST_ID)!.shadowRoot!; }
  function input(): HTMLInputElement { return sh().querySelector<HTMLInputElement>('.search input')!; }
  function count(): HTMLElement { return sh().querySelector<HTMLElement>('.search .count')!; }
  function type(q: string): void {
    input().value = q;
    input().dispatchEvent(new Event('input', { bubbles: true }));
  }
  function key(k: string, shift = false): KeyboardEvent {
    const e = new KeyboardEvent('keydown', { key: k, shiftKey: shift, bubbles: true, composed: true, cancelable: true });
    input().dispatchEvent(e);
    return e;
  }
  function setup(lines: string[]): HTMLDivElement[] {
    document.body.replaceChildren();
    panel = createTranscriptPanel({ onSeek: () => {} });
    lines.forEach((english, i) => panel!.append({ id: i + 1, english, videoTime: (i + 1) * 10 }));
    const rows = Array.from(sh().querySelectorAll<HTMLDivElement>('.row'));
    rows.forEach((r) => { r.scrollIntoView = vi.fn(); });
    return rows;
  }

  it('未入力では件数と移動ボタンを出さない', () => {
    setup(['I run', 'walk']);
    expect(sh().querySelector('.search')!.classList.contains('has-query')).toBe(false);
  });

  it('入力すると一番新しい一致を選んでスクロールし、件数を n/m で出す', () => {
    const rows = setup(['I run', 'walk', 'they RUN and run']);
    type('run');
    expect(sh().querySelector('.search')!.classList.contains('has-query')).toBe(true);
    expect(count().textContent).toBe('3/3');
    expect(rows[2].scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
  });

  it('Enter で次（端で先頭へ）、Shift+Enter で前、ボタンでも動く', () => {
    const rows = setup(['I run', 'walk', 'run']);
    type('run');
    expect(count().textContent).toBe('2/2');
    key('Enter');
    expect(count().textContent).toBe('1/2');
    expect(rows[0].scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    key('Enter', true);
    expect(count().textContent).toBe('2/2');
    sh().querySelector<HTMLButtonElement>('.search .prev')!.click();
    expect(count().textContent).toBe('1/2');
    sh().querySelector<HTMLButtonElement>('.search .next')!.click();
    expect(count().textContent).toBe('2/2');
  });

  it('一致なしは 0件', () => {
    setup(['I run']);
    type('zzz');
    expect(count().textContent).toBe('0件');
  });

  it('× と Esc で検索を消す', () => {
    setup(['I run']);
    type('run');
    sh().querySelector<HTMLButtonElement>('.search .clear-search')!.click();
    expect(input().value).toBe('');
    expect(sh().querySelector('.search')!.classList.contains('has-query')).toBe(false);
    type('run');
    key('Escape');
    expect(input().value).toBe('');
  });

  it('検索中に字幕が増えると件数が増え、選択中の一致とスクロールはそのまま', () => {
    const rows = setup(['I run', 'run']);
    type('run');
    key('Enter'); // 1/2（先頭行）を選ぶ
    (rows[0].scrollIntoView as ReturnType<typeof vi.fn>).mockClear();
    panel!.append({ id: 9, english: 'run again', videoTime: 100 });
    expect(count().textContent).toBe('1/3');
    expect(rows[0].scrollIntoView).not.toHaveBeenCalled();
  });

  it('全消去で 0件になり、検索語は残る', () => {
    setup(['I run']);
    type('run');
    panel!.clear();
    expect(input().value).toBe('run');
    expect(count().textContent).toBe('0件');
  });

  it('入力欄のキーはページ（サイトのショートカット）へ伝えない', () => {
    setup(['I run']);
    const onDoc = vi.fn();
    document.addEventListener('keydown', onDoc);
    try {
      key(' ');
      key('f');
      expect(onDoc).not.toHaveBeenCalled();
    } finally { document.removeEventListener('keydown', onDoc); }
  });

  it('一致へ移動したら追従スクロールを止める（再生が進んでも勝手に戻らない）', () => {
    const rows = setup(['I run', 'walk', 'talk']);
    type('run');
    (rows[2].scrollIntoView as ReturnType<typeof vi.fn>).mockClear();
    panel!.updateActiveByTime(30);
    expect(rows[2].scrollIntoView).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 3: 失敗を確認** — `npx vitest run tests/transcriptPanel.test.ts -t 字幕履歴の検索` → `.search` が無いので FAIL。

- [ ] **Step 4: CSS を追加** — `transcriptPanel.ts` の STYLES、`.list { ... }` 行の直前に

```css
/* ヘッダー直下の検索バー。未入力では件数・移動ボタン・×を隠す（.has-query で出す）。 */
.search {
  flex: 0 0 auto; display: flex; align-items: center; gap: 4px;
  padding: 6px 10px 6px 12px; border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}
.search .field { position: relative; flex: 1 1 auto; min-width: 0; display: flex; align-items: center; }
.search .field svg { position: absolute; left: 8px; color: rgba(255, 255, 255, 0.55); pointer-events: none; }
.search input {
  width: 100%; box-sizing: border-box; padding: 5px 8px 5px 27px;
  border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 999px;
  background: rgba(255, 255, 255, 0.08); color: #f3f3f3; outline: none; text-shadow: none;
  font: inherit; font-size: 12px; line-height: 1.3;
}
.search input::placeholder { color: rgba(255, 255, 255, 0.45); }
.search input:focus { border-color: #8ab4ff; background: rgba(255, 255, 255, 0.12); }
.search .count { flex: none; min-width: 34px; text-align: center; font-size: 11px; color: rgba(255, 255, 255, 0.7); font-variant-numeric: tabular-nums; }
.search button {
  flex: none; display: inline-flex; align-items: center; justify-content: center;
  width: 24px; height: 24px; padding: 0; border: none; border-radius: 50%;
  background: transparent; color: #ddd; cursor: pointer;
}
.search button:hover { background: rgba(255, 255, 255, 0.16); color: #fff; }
.search button:disabled { opacity: 0.35; cursor: default; background: transparent; }
.search button:focus-visible { outline: 2px solid #8ab4ff; outline-offset: 1px; }
.search:not(.has-query) .count, .search:not(.has-query) button { display: none; }
/* 一致箇所の塗り（CSS Custom Highlight API）。選択中の一致は濃い橙。 */
::highlight(us-search-hit) { background-color: rgba(255, 214, 102, 0.38); color: #fff; }
::highlight(us-search-current) { background-color: #ff9f1a; color: #111; }
```

- [ ] **Step 5: DOM を組む** — `transcriptPanel.ts` の import に追加

```ts
import { createChevronDownIcon, createChevronUpIcon, createCloseIcon, createSearchIcon, createSpeakerButton, createTrashIcon } from './icons';
import { findMatches, stepMatch, type SearchMatch } from './transcriptSearch';
```

`header.append(title, actions);` の直後に検索バーを作り、`panel.append(header, list, jumpButton);` を `panel.append(header, searchBar, list, jumpButton);` に変える。

```ts
  // --- 検索バー（ヘッダー直下）---
  const searchBar = document.createElement('div');
  searchBar.className = 'search';
  const searchField = document.createElement('label');
  searchField.className = 'field';
  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.placeholder = 'Search subtitles';
  searchInput.setAttribute('aria-label', 'Search subtitles');
  searchInput.autocomplete = 'off';
  searchInput.spellcheck = false;
  searchField.append(createSearchIcon(), searchInput);
  const searchCount = document.createElement('span');
  searchCount.className = 'count';
  const makeSearchButton = (cls: string, icon: SVGSVGElement, label: string): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.append(icon);
    return b;
  };
  const prevButton = makeSearchButton('prev', createChevronUpIcon(), 'Previous match (Shift+Enter)');
  const nextButton = makeSearchButton('next', createChevronDownIcon(), 'Next match (Enter)');
  const clearSearchButton = makeSearchButton('clear-search', createCloseIcon(12), 'Clear search (Esc)');
  searchBar.append(searchField, searchCount, prevButton, nextButton, clearSearchButton);
```

- [ ] **Step 6: 検索処理を実装** — `function followBottom()` の直前に

```ts
  // --- 字幕履歴の検索 ---
  // 一致は「行（rows の並び）× その行の .en 内の位置」。塗りは CSS Custom Highlight API で行い、
  // 単語 span の DOM は変えない（ホバー解説の仕掛けをそのまま使えるように）。
  let searchMatches: SearchMatch[] = [];
  let searchIndex = -1;
  const highlights = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights;
  const HighlightCtor = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;

  const enOf = (el: HTMLDivElement): HTMLElement | null => el.querySelector<HTMLElement>('.en');

  /** .en 内の英文の位置 [start, end) を、テキストノードをたどって Range にする。 */
  const rangeIn = (en: HTMLElement, start: number, end: number): Range | null => {
    const walker = document.createTreeWalker(en, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let pos = 0;
    let startSet = false;
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const len = node.data.length;
      if (!startSet && start < pos + len) {
        range.setStart(node, start - pos);
        startSet = true;
      }
      if (startSet && end <= pos + len) {
        range.setEnd(node, end - pos);
        return range;
      }
      pos += len;
    }
    return null;
  };

  const paintSearch = (): void => {
    if (!highlights || !HighlightCtor) return;
    const hit: Range[] = [];
    const current: Range[] = [];
    searchMatches.forEach((m, i) => {
      const en = rows[m.row] ? enOf(rows[m.row].el) : null;
      const r = en ? rangeIn(en, m.start, m.end) : null;
      if (r) (i === searchIndex ? current : hit).push(r);
    });
    highlights.set('us-search-hit', new HighlightCtor(...hit));
    highlights.set('us-search-current', new HighlightCtor(...current));
  };

  const updateSearchUi = (): void => {
    const hasQuery = searchInput.value.trim() !== '';
    searchBar.classList.toggle('has-query', hasQuery);
    searchCount.textContent = searchMatches.length === 0 ? '0件' : `${searchIndex + 1}/${searchMatches.length}`;
    prevButton.disabled = nextButton.disabled = searchMatches.length === 0;
  };

  /** 選択中の一致の行を見える位置へ出す。再生への追従は止める（すぐ再生中の行へ引き戻されないように）。 */
  const revealCurrentMatch = (): void => {
    const m = searchMatches[searchIndex];
    if (!m) return;
    following = false;
    rows[m.row]?.el.scrollIntoView?.({ block: 'center' });
    updateJumpButton();
  };

  /**
   * 一致を計算し直す。jumpToLatest=true（入力時）は一番新しい一致を選んでスクロールする。
   * false（字幕の追加・更新時）は選択中の一致の行要素と位置を保ち、スクロールしない。
   */
  const recomputeSearch = (jumpToLatest: boolean): void => {
    const prev = searchMatches[searchIndex];
    const prevEl = prev ? rows[prev.row]?.el : undefined;
    searchMatches = findMatches(rows.map((r) => enOf(r.el)?.textContent ?? ''), searchInput.value);
    if (jumpToLatest) {
      searchIndex = searchMatches.length - 1;
    } else if (searchMatches.length === 0) {
      searchIndex = -1;
    } else {
      const same = prev
        ? searchMatches.findIndex((m) => rows[m.row].el === prevEl && m.start === prev.start)
        : -1;
      searchIndex = same !== -1 ? same : Math.min(Math.max(searchIndex, 0), searchMatches.length - 1);
    }
    updateSearchUi();
    paintSearch();
    if (jumpToLatest) revealCurrentMatch();
  };

  const stepSearch = (dir: 1 | -1): void => {
    searchIndex = stepMatch(searchIndex, searchMatches.length, dir);
    updateSearchUi();
    paintSearch();
    revealCurrentMatch();
  };

  const clearSearch = (): void => {
    searchInput.value = '';
    recomputeSearch(false);
  };

  searchInput.addEventListener('input', () => recomputeSearch(true));
  // 入力欄のキーはページへ伝えない。伝わると YouTube / Prime のショートカット
  // （スペースで一時停止・f で全画面・矢印でシークなど）が文字入力のたびに動いてしまう。
  for (const type of ['keydown', 'keyup', 'keypress'] as const) {
    searchInput.addEventListener(type, (e) => e.stopPropagation());
  }
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      stepSearch(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      hideHoverPopup();
      clearSearch();
    }
  });
  prevButton.addEventListener('click', () => stepSearch(-1));
  nextButton.addEventListener('click', () => stepSearch(1));
  clearSearchButton.addEventListener('click', () => {
    clearSearch();
    searchInput.focus();
  });
  updateSearchUi();
```

注: Esc は input で stopPropagation するため document の `onHoverKeyDown` に届かない。そのため上で `hideHoverPopup()` を直接呼ぶ。`hideHoverPopup` は関数宣言でなければこの位置から参照できないので、`grep -n "hideHoverPopup =" src/content/transcriptPanel.ts` で const 定義か確認し、const なら呼び出しはイベント発火時（定義後）なので問題ない。

- [ ] **Step 7: 字幕の増減に追従させる**
  - `append()` の既存行更新ブロック内、`followBottom();\n      return;` の `return` 直前に `if (searchInput.value.trim()) recomputeSearch(false);` を入れる。
  - `append()` の末尾（`if (index === -1) {...} else {...}` の後）に `if (searchInput.value.trim()) recomputeSearch(false);` を入れる。
  - `clear()` の末尾（`updateJumpButton();` の後）に `recomputeSearch(false);` を入れる（検索語は残し 0件にする）。
  - `destroy()` で `highlights?.delete('us-search-hit'); highlights?.delete('us-search-current');` を呼ぶ。

- [ ] **Step 8: 通過を確認** — `npx vitest run tests/transcriptPanel.test.ts tests/transcriptSearch.test.ts` → 全 PASS。続けて `npx tsc --noEmit` → エラーなし。

- [ ] **Step 9: バージョンを 0.22.0 へ** — `manifest.json` と `package.json` の `"version": "0.21.1"` を `"version": "0.22.0"` に（package-lock.json の先頭 2 箇所の version も揃える）。

- [ ] **Step 10: コミット**

```bash
git add src/content/icons.ts src/content/transcriptPanel.ts tests/transcriptPanel.test.ts manifest.json package.json package-lock.json
git commit -m "feat: 字幕履歴パネルに単語検索ボックスを追加し、0.22.0 に上げる"
```
