import { tokenizeLine } from '../shared/tokenize';
import type { WordSense } from '../shared/explanation';
import { cambridgeUrl, formatIpaForDisplay, type BaseWord } from '../shared/dictionary';
import { createChevronDownIcon, createChevronUpIcon, createCloseIcon, createSearchIcon, createSpeakerButton, createTrashIcon } from './icons';
import { findMatches, stepMatch, type SearchMatch } from './transcriptSearch';
import { isYouTube, shieldFromNetflixPlayer } from './site';
import { pickNeighbors } from './captionContext';
import type { AskTurn, CaptionNeighbors } from '../shared/types';
import type { PageUse } from '../shared/presence';
import { ASK_STYLES, createAskBox, type AskBox, type AskResult } from './askBox';
import { isUserClick } from './userClick';

// Prime Video・Netflix 用の上下の空け幅。上はプレイヤー右上のアイコン（字幕・設定・全画面など）の下、
// 下はシークバーと再生ボタン群の上から外して、プレイヤーの操作部品にパネルが被らないようにする。
const PRIME_TOP_OFFSET_PX = 96;
const PRIME_BOTTOM_OFFSET_PX = 140;

export interface TranscriptEntry {
  /** 行を一意に識別する連番（翻訳の後追い更新に使う）。 */
  id: number;
  /** 整形済み（truecase 適用後）の英文。 */
  english: string;
  /** この字幕が出た瞬間の動画再生位置（秒）。クリックで巻き戻す先。 */
  videoTime: number;
}

/** ホバーで取得する文の意味（成功＝和訳＋解説／失敗＝メッセージ）。 */
export type TranscriptMeaning =
  | { ok: true; translation: string; explanation: string }
  | TranscriptError;

/**
 * 取得の失敗。login=true は Claude サブスク接続の再ログインで直るエラー（AUTH）で、
 * 文言の下に「ブラウザでログイン」ボタンを添える（onLogin があるときだけ）。
 */
export interface TranscriptError {
  ok: false;
  error: string;
  login?: boolean;
}

/** 「ブラウザでログイン」の結果。失敗時の retry=true はボタンを押し直せる失敗（ログイン失敗・取り消し）。 */
export type TranscriptLoginResult = { ok: true } | { ok: false; error: string; retry: boolean };

/** ホバーで取得する単語の発音情報（IPA＋音源URL。どちらも無ければ null）。 */
export interface TranscriptWordInfo {
  ipa: string | null;
  audioUrl: string | null;
  /** Cambridge で引いた見出し語が単語と違うとき（strips → strip）。リンクをその語のページに向ける。 */
  headword?: string;
  /** 単語が変化形で、Cambridge の音声が原形のものだったときの原形とその発音（cats → cat）。 */
  base?: BaseWord;
}

/** ホバーで取得する単語の意味（成功＝品詞別訳＋解説／失敗＝メッセージ）。 */
export type TranscriptWordMeaning =
  | { ok: true; senses: WordSense[]; explanation: string; verbBase?: string }
  | TranscriptError;

export interface TranscriptPanelCallbacks {
  /** 行クリックでその場面へシークする。 */
  onSeek: (videoTime: number) => void;
  /** 単語をクリックしたときに、ポップアップを出すのに加えて行う処理（動画の一時停止など）。 */
  onWordClick?: () => void;
  /**
   * 単語をクリックしたとき、その単語の意味（品詞別訳＋解説）を取得する。ポップアップ上段に出す。
   * neighbors はリスト上の前後の字幕（文やフレーズが字幕をまたいで切れているときの手がかり）。
   */
  onExplainWord?: (word: string, sentence: string, neighbors: CaptionNeighbors) => Promise<TranscriptWordMeaning>;
  /** 単語をクリックしたとき、その単語を含む字幕一文の意味（和訳＋解説）を取得する。ポップアップ下段に出す。
   * 行の表示のために取得している途中でカーソルが行を離れたら、signal で中断を伝える。
   */
  onExplain?: (sentence: string, neighbors: CaptionNeighbors, signal: AbortSignal) => Promise<TranscriptMeaning>;
  /**
   * エラーの「ブラウザでログイン」ボタンで Claude サブスク接続の再ログインを依頼する。
   * 成功したら、そのボタンを出していたポップアップ・行の解説を取り直す。
   */
  onLogin?: () => Promise<TranscriptLoginResult>;
  /**
   * 行の和訳＋解説の下、または単語ポップアップの下端の質問欄から質問されたとき。未指定なら質問欄を出さない。
   * selection は単語ポップアップから質問したときだけ入る。
   */
  onAsk?: (q: {
    question: string; history: AskTurn[]; sentence: string; selection?: string; explanation?: string; neighbors: CaptionNeighbors;
  }) => Promise<AskResult>;
  /** 質問を書き始めたとき（書いている間に行が流れないよう動画を止める）。 */
  onAskStart?: () => void;
  /** 単語をクリックしたとき、その単語の発音情報（IPA＋音源URL）を取得する。単語の横に IPA を出す。 */
  onLookupWordInfo?: (word: string) => Promise<TranscriptWordInfo>;
  /** 解説で分かった原形（went → go）の発音を取得する。 */
  onLookupBaseWord?: (word: string) => Promise<BaseWord>;
  /** 指定時は単語の横に 🔊 を出し、押すと発音を再生する。audioUrl は取得済みの音源（未取得なら null）。 */
  onPlayAudio?: (word: string, audioUrl: string | null) => void;
  /** ヘッダーの消去ボタンクリックで履歴を全消去する（未指定ならボタンを出さない）。 */
  onClearHistory?: () => void;
  /** 履歴パネルにカーソルが入った（一時停止用。字幕ホバーと同じ通知）。 */
  onHoverStart?: () => void;
  /**
   * 履歴パネルのホバーが終わった（パネルからも単語ポップアップからも外れた）。
   * resume=false は履歴の全消去でポップアップを閉じたときで、再開はしない。
   */
  onHoverEnd?: (opts: { resume: boolean }) => void;
  /** パネルが開いた／閉じたとき（Close・☰・toggleOpen のどれでも）。字幕下の開閉ボタンの点灯用。 */
  onOpenChange?: (open: boolean) => void;
  /**
   * 単語ポップアップを重ねたくない領域（動画上の字幕と操作ボタン）のビューポート座標。無ければ null。
   * 位置を決めるたびに聞き直す（字幕の行数や位置の変化に追従するため）。
   */
  getAvoidRect?: () => DOMRect | null;
}

export interface TranscriptPanel {
  setVisible(visible: boolean): void;
  /** パネルを開閉する（開いていれば閉じ、閉じていれば開く）。setVisible（ページ単位の出し入れ）とは別。 */
  toggleOpen(): void;
  /** 同じ ID は英文を更新し、行の位置と開始時刻を維持する。 */
  append(entry: TranscriptEntry): void;
  setTranslation(id: number, japanese: string, expectedEnglish?: string): void;
  /** 動画の現在再生位置（秒）から、いま再生中の行を判定して .active を付け替える。 */
  updateActiveByTime(currentTime: number): void;
  /**
   * 履歴を消す（別作品・別エピソードへ切り替えたときに呼ぶ）。`keep` を渡すと、true を返した行は
   * 残す（話の切り替えに遅れて気づいたとき、もう記録した新しい話の行を消さないため）。
   */
  clear(keep?: (entry: TranscriptEntry) => boolean): void;
  /** 開いて表示中のパネル（カード）のビューポート座標。閉じている・非表示なら null。字幕のポップアップを被せないため。 */
  occupiedRect(): DOMRect | null;
  /** 自動更新の切り替えを待たせる必要があるか（質問欄を使っている・解説を開いている・リストにカーソルを乗せている）。 */
  pageUse(): PageUse;
  destroy(): void;
}

/**
 * 追従スクロールを続けるかどうかを決める純粋関数。
 * - プログラム由来のスクロール（こちらが scrollIntoView した結果）は無視し、状態を保つ。
 * - 手動スクロール時は、アクティブ行が可視範囲にある／最下部付近にあるときだけ追従を再開する。
 */
export function nextFollowState(opts: {
  wasFollowing: boolean;
  isProgrammatic: boolean;
  activeRowVisible: boolean;
  nearBottom: boolean;
}): boolean {
  if (opts.isProgrammatic) return opts.wasFollowing;
  return opts.activeRowVisible || opts.nearBottom;
}

/**
 * 再生中の行がリストの可視範囲の上下どちらへ外れているかを返す純粋関数（見えていれば null）。
 * リストの高さが 0（パネルが閉じている・レイアウト前）のときは判定できないので null。
 */
export function activeRowOffscreen(
  row: { top: number; bottom: number },
  list: { top: number; bottom: number },
): 'above' | 'below' | null {
  if (list.bottom - list.top <= 0) return null;
  if (row.bottom <= list.top) return 'above';
  if (row.top >= list.bottom) return 'below';
  return null;
}

/** 字幕を避けて置くとき、これより低くしか取れないなら避けるのをあきらめる（読めないほど小さくしない）。 */
const MIN_AVOID_POPUP_HEIGHT = 120;

/**
 * 単語ポップアップの縦位置と高さを、避けたい領域（動画上の字幕）に重ならないよう決める純粋関数。
 * 横に重ならない・もともと縦に重ならないときは動かさない。重なるなら、領域の上と下のうち
 * 入る側（両方入るなら移動が小さい側）へ置く。どちらにも入らなければ広い側に高さを詰める。
 */
export function avoidVertically(
  box: { left: number; top: number; width: number; height: number },
  avoid: { left: number; top: number; right: number; bottom: number } | null,
  viewportHeight: number,
  margin: number,
): { top: number; height: number } {
  const { left, top, width, height } = box;
  const keep = { top, height };
  if (!avoid || left >= avoid.right + margin || left + width <= avoid.left - margin) return keep;
  if (top >= avoid.bottom + margin || top + height <= avoid.top - margin) return keep;
  const spaceAbove = avoid.top - margin * 2;
  const spaceBelow = viewportHeight - avoid.bottom - margin * 2;
  const aboveTop = avoid.top - margin - height;
  const belowTop = avoid.bottom + margin;
  const fitsAbove = height <= spaceAbove;
  const fitsBelow = height <= spaceBelow;
  if (fitsAbove && (!fitsBelow || top - aboveTop <= belowTop - top)) return { top: aboveTop, height };
  if (fitsBelow) return { top: belowTop, height };
  if (Math.max(spaceAbove, spaceBelow) < MIN_AVOID_POPUP_HEIGHT) return keep;
  return spaceAbove >= spaceBelow
    ? { top: margin, height: spaceAbove }
    : { top: belowTop, height: spaceBelow };
}

export interface ReopenPosition {
  left: number;
  top: number;
}

const REOPEN_SIZE = 28;
const REOPEN_MARGIN = 4;
const DRAG_THRESHOLD_PX = 4;
const REOPEN_POSITION_KEY = 'transcriptReopenPosition';

/** 再表示ボタンの左上座標を、ボタン全体が画面内（余白つき）に収まるよう丸める純粋関数。 */
export function clampReopenPosition(
  pos: ReopenPosition,
  box: { width: number; height: number; viewportWidth: number; viewportHeight: number },
): ReopenPosition {
  const maxLeft = Math.max(REOPEN_MARGIN, box.viewportWidth - box.width - REOPEN_MARGIN);
  const maxTop = Math.max(REOPEN_MARGIN, box.viewportHeight - box.height - REOPEN_MARGIN);
  return {
    left: Math.round(Math.min(Math.max(pos.left, REOPEN_MARGIN), maxLeft)),
    top: Math.round(Math.min(Math.max(pos.top, REOPEN_MARGIN), maxTop)),
  };
}

async function loadReopenPosition(): Promise<ReopenPosition | null> {
  try {
    const stored = await chrome.storage.local.get(REOPEN_POSITION_KEY);
    const pos = stored[REOPEN_POSITION_KEY] as Partial<ReopenPosition> | undefined;
    if (pos && Number.isFinite(pos.left) && Number.isFinite(pos.top)) {
      return { left: pos.left as number, top: pos.top as number };
    }
  } catch {
    // 拡張の再読み込み直後などで storage が使えなくても、既定位置で動かす。
  }
  return null;
}

function saveReopenPosition(pos: ReopenPosition): void {
  try {
    void chrome.storage.local.set({ [REOPEN_POSITION_KEY]: pos }).catch(() => {});
  } catch {
    // 保存できなくてもこのページ内では動かした位置のまま使える。
  }
}

/** 字幕（overlay）のホストと同じ重なり順。単語ポップアップを開いている間だけ 1 つ上げて、字幕より手前に出す。 */
const HOST_Z_INDEX = 2147483000;

const STYLES = `
.host {
  position: fixed; top: calc(var(--us-top-offset, 0px) + 12px); right: 12px; width: 320px;
  height: calc(100% - var(--us-top-offset, 0px) - 24px);
  /* 下端にジャンプボタンの場所を常に空けておく（ボタンの出入りでリストの高さが変わらないように）。
     ボタンが無い間、その空きが裏のページのクリックを塞がないよう、操作はカードとボタンだけで受ける。 */
  --us-jump-height: 40px;
  z-index: 2147483000; pointer-events: none;
  font-family: -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif;
}
.panel {
  position: relative; box-sizing: border-box; pointer-events: auto;
  display: flex; flex-direction: column; height: calc(100% - var(--us-jump-height));
  /* 画面端に貼り付けた板ではなく、角丸の浮きカードにする。YouTube は地を透かさない。 */
  border-radius: 14px; overflow: hidden;
  background: rgb(22, 24, 29); color: #f3f3f3;
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
}
.header {
  flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between;
  padding: 10px 12px 10px 14px; font-size: 12px; font-weight: 700; letter-spacing: 0.02em;
  color: rgba(255, 255, 255, 0.85); border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}
.header .actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.header .actions button {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 5px 8px; border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 999px;
  background: rgba(255, 255, 255, 0.08); color: #eee; cursor: pointer; text-shadow: none;
  font: inherit; font-size: 12px; font-weight: 500; line-height: 1.2;
}
.header .actions button:hover { background: rgba(255, 255, 255, 0.18); color: #fff; }
.header .actions button:focus-visible { outline: 2px solid #8ab4ff; outline-offset: 2px; }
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
.search input::-webkit-search-cancel-button { -webkit-appearance: none; display: none; }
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
/* 一致箇所の塗り（CSS Custom Highlight API）。全一致は薄い橙（ホバー中の単語の薄い黄と見分ける）、選択中の一致は濃い橙。 */
::highlight(us-search-hit) { background-color: rgba(255, 140, 0, 0.35); color: #fff; }
::highlight(us-search-current) { background-color: #ff9f1a; color: #111; }
.list { flex: 1 1 auto; overflow-y: auto; padding: 6px 0; }
.row {
  position: relative;
  padding: 8px 12px 8px 16px; cursor: pointer; border-bottom: 1px solid rgba(255,255,255,0.05);
}
.row:hover { background: rgba(86, 156, 255, 0.18); }
/* 再生中の行。濃い青の地＋太い左帯＋▶印＋枠線で、流し見でも一目で分かるようにする。 */
.row.active,
.row.active:hover {
  background: rgba(86, 156, 255, 0.34);
  box-shadow: inset 5px 0 0 #6fadff, inset 0 0 0 1px rgba(138, 180, 255, 0.75);
}
.row.active::before {
  content: ''; position: absolute; left: 7px; top: 50%; transform: translateY(-50%);
  border-style: solid; border-width: 5px 0 5px 6px;
  border-color: transparent transparent transparent #cfe2ff;
}
.row.active .en { color: #fff; }
/* 再生中の行が画面外にあるとき、カードの直下にくっつけて出すジャンプボタン。字幕の行には重ねない。 */
.jump {
  position: relative; box-sizing: border-box; width: 100%; height: var(--us-jump-height);
  display: none; align-items: center; justify-content: center;
  padding: 0 14px; border: 1px solid #8ab4ff; border-radius: 0 0 14px 14px;
  background: #2f6fd6; color: #fff; cursor: pointer; pointer-events: auto;
  font: inherit; font-size: 13px; font-weight: 700; line-height: 1.2; white-space: nowrap;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
}
/* ボタンが出ている間は、カードの下の角を落として1枚につなげる。 */
.panel:has(+ .jump.show) { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
.jump.show { display: inline-flex; }
.jump:hover { background: #3d80ea; }
.jump:focus-visible { outline: 2px solid #fff; outline-offset: -4px; }
.row .en { font-size: 13px; line-height: 1.4; }
.row .ja { font-size: 12px; line-height: 1.4; color: #ffe08a; margin-top: 2px; }
.row .en .word { border-radius: 3px; padding: 0 1px; transition: background 0.1s; }
.row .en .word:hover { background: rgba(255, 255, 255, 0.22); }
/* ポップアップがいま説明している単語。カーソルを外しても、どの単語の解説かが分かるよう残す。 */
.row .en .word.popup-target,
.row .en .word.popup-target:hover {
  background: rgba(255, 224, 138, 0.32); color: #fff;
  box-shadow: inset 0 -2px 0 #ffe08a;
}
.reopen {
  position: fixed; top: calc(var(--us-top-offset, 0px) + 12px); right: 12px; z-index: 2147483000;
  width: 32px; height: 32px; padding: 0;
  display: flex; align-items: center; justify-content: center;
  background: rgb(22, 24, 29); color: #fff; border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 50%; font-size: 14px; line-height: 1; cursor: grab;
  pointer-events: auto; touch-action: none; user-select: none;
  font-family: -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif;
}
.reopen.dragging { cursor: grabbing; }
/* --- Prime Video・Netflix の見た目 ---
 * 形は YouTube と同じカード。Prime は映像の上に重なるので、普段は地を薄く透かし、
 * カーソルを乗せて読むときだけ濃くする。上下はプレイヤーの操作部品を避ける。 */
:host([data-site="prime"]) .host {
  top: var(--us-top-offset, 0px); right: 16px; width: 300px;
  height: calc(100% - var(--us-top-offset, 0px) - var(--us-bottom-offset, 0px));
  min-height: 220px;
}
:host([data-site="prime"]) .panel {
  background: rgba(15, 17, 22, 0.5);
  backdrop-filter: blur(16px) saturate(1.2);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
  transition: background 0.2s;
}
:host([data-site="prime"]) .host:hover .panel { background: rgba(15, 17, 22, 0.86); }
:host([data-site="prime"]) .reopen {
  top: calc(var(--us-top-offset, 0px) + 8px); right: 16px;
  background: rgba(15, 17, 22, 0.6); backdrop-filter: blur(12px);
}
/* 幅は内容によらず固定する（読み込み中→結果で幅が変わると、中身の折り返し・高さごと変わってずれるため）。 */
.hover-popup {
  position: fixed; box-sizing: border-box; width: 320px; max-width: calc(100vw - 16px);
  background: #1e1e1e; color: #f3f3f3; border: 1px solid #444; border-radius: 10px;
  padding: 10px 12px; box-shadow: 0 8px 28px rgba(0, 0, 0, 0.5);
  font-size: 13px; line-height: 1.6; pointer-events: auto; z-index: 2147483001;
  font-family: -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif;
  /* 背は開いた時点の高さで固定し（hoverFixedHeight）、結果がそれより多いぶんは中でスクロールする。 */
  overflow-y: auto; overscroll-behavior: contain;
  /* 全画面ではプレイヤーの中に入り、プレイヤーの user-select: none を引き継ぐので、明示的に text へ戻す。 */
  -webkit-user-select: text; user-select: text; cursor: auto;
}
.hover-popup button { -webkit-user-select: none; user-select: none; }
.hover-popup .hp-section { display: flex; flex-direction: column; }
.hover-popup .hp-section + .hp-section { margin-top: 8px; padding-top: 8px; border-top: 1px solid #3a3a3a; }
.hover-popup .hp-word-line { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; flex-wrap: wrap; }
.hover-popup .hp-word-head { font-size: 15px; font-weight: 700; color: #8ab4ff; }
.hover-popup .hp-audio-btn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 26px; height: 26px; padding: 0; flex: none;
  border: 1px solid #2f3b52; border-radius: 50%; background: transparent;
  color: #8ab4ff; cursor: pointer; transition: background 0.15s, color 0.15s;
}
.hover-popup .hp-audio-btn:hover { background: rgba(86, 156, 255, 0.15); color: #b3cdff; }
.hover-popup .hp-audio-btn:active { background: rgba(86, 156, 255, 0.28); }
.hover-popup .hp-ipa { color: #b9c4d6; font-size: 13px; font-family: "SF Mono", Menlo, Consolas, monospace; }
.hover-popup .hp-base { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; }
/* 改行用の要素の上下に行間が1つずつ入るので、行間は 3px にして元の形と原形の間を 6px にする。 */
.hover-popup .hp-word-line:has(.hp-base-break) { row-gap: 3px; }
.hover-popup .hp-base-break { flex-basis: 100%; height: 0; }
.hover-popup .hp-base-arrow { color: #888; }
.hover-popup .hp-link {
  margin-left: auto; color: #8ab4ff; text-decoration: none; font-size: 12px; line-height: 1.2;
  border: 1px solid #2f3b52; border-radius: 6px; padding: 3px 8px; white-space: nowrap;
}
.hover-popup .hp-link:hover { background: rgba(86, 156, 255, 0.15); }
.hover-popup .hp-label { font-size: 11px; color: #8ab4ff; font-weight: 700; margin-bottom: 2px; }
.hover-popup .hp-senses {
  display: grid; grid-template-columns: auto 1fr; column-gap: 10px; row-gap: 2px;
  margin: 0 0 4px;
}
.hover-popup .hp-pos {
  color: #b9c4d6; font-size: 12px; white-space: nowrap;
  font-family: "SF Mono", Menlo, Consolas, monospace;
}
.hover-popup .hp-gloss { color: #d8d8d8; font-size: 12px; }
.hover-popup .hp-def { grid-column: 2; color: #a9a9a9; font-size: 11px; line-height: 1.45; margin: -1px 0 3px; }
.hover-popup .hp-trans { color: #ffe08a; white-space: pre-wrap; margin-bottom: 4px; }
.hover-popup .hp-expl { white-space: pre-wrap; color: #cfcfcf; font-size: 12px; }
.hover-popup .hp-body { white-space: pre-wrap; }
.hover-popup .hp-body.loading { opacity: 0.7; }
.hover-popup .hp-body.err { color: #ff8a8a; }
.login-btn { display: block; margin-top: 6px; padding: 3px 10px; border: 1px solid #8ab4ff; border-radius: 6px; background: transparent; color: #cfe0ff; font: inherit; font-size: 12px; cursor: pointer; }
.login-btn:hover:not(:disabled) { background: rgba(138, 180, 255, 0.15); }
.login-btn:disabled { opacity: 0.7; cursor: default; }
/* 読み込み中のスケルトン。1 本の高さ＝その場所に入る文字 1 行ぶん（字の大きさ×行の高さ）にして、
   結果が届いて文字に置き換わっても背の高さがほぼ変わらないようにする。 */
.hover-popup .hp-skeleton { display: flex; flex-direction: column; }
.hover-popup .hp-skel-line { height: 1.6em; display: flex; align-items: center; }
.hover-popup .hp-skel-line::before {
  content: ''; display: block; width: 100%; height: 0.8em; border-radius: 4px;
  background: #343434; animation: us-hp-skel-pulse 1.2s ease-in-out infinite;
}
.hover-popup .hp-skel-line:last-child::before { width: 60%; }
/* 品詞の訳（.hp-gloss と同じ 12px）と、その下の英語の定義（.hp-def と同じ 11px・行の高さ・余白）。 */
.hover-popup .hp-skel-gloss { font-size: 12px; margin-top: 2px; }
.hover-popup .hp-skel-gloss::before { width: 55%; }
.hover-popup .hp-skel-def { font-size: 11px; height: 1.45em; margin: -1px 0 3px; padding-left: 56px; }
.hover-popup .hp-skel-def.hp-skel-last::before { width: 70%; }
.hover-popup .hp-skel-senses { margin-bottom: 4px; }
.hover-popup .hp-skeleton .hp-expl, .hover-popup .hp-skeleton .hp-trans { display: flex; flex-direction: column; }
@keyframes us-hp-skel-pulse { 0%, 100% { opacity: 0.55; } 50% { opacity: 1; } }
/* 行の単語以外ホバーで英文の下に差し込む和訳＋解説（出したまま残す）。 */
.row .row-meaning { margin-top: 4px; }
.row .row-meaning .rm-trans { font-size: 12px; line-height: 1.4; color: #ffe08a; white-space: pre-wrap; }
/* 応答の後にデュアル字幕の和訳（.ja）が届いた行では、差し込んだ和訳を隠して重複させない。 */
.row .ja:not(:empty) ~ .row-meaning .rm-trans { display: none; }
.row .row-meaning .rm-expl { font-size: 11.5px; line-height: 1.45; color: #c8c8c8; white-space: pre-wrap; margin-top: 2px; }
.row .row-meaning .rm-body { font-size: 12px; line-height: 1.4; white-space: pre-wrap; }
.row .row-meaning .rm-body.loading { opacity: 0.7; }
.row .row-meaning .rm-body.err { color: #ff8a8a; }
${ASK_STYLES}
.row .ask-turn { font-size: 12px; line-height: 1.5; }
.row .ask-q { color: #cfe0ff; }
.row .ask-form { margin-top: 8px; }
.row .ask-input { font-size: 12px; }
/* 単語ポップアップの質問欄。下端に貼り付け、解説をスクロールしていても常に見えるようにする。 */
.hover-popup.has-ask { display: flex; flex-direction: column; padding-right: 26px; padding-bottom: 0; }
.hover-popup.has-ask > *, .hover-popup .ask-turns, .hover-popup .ask-form { flex-shrink: 0; }
.hover-popup .ask-turns { margin-bottom: 10px; -webkit-user-select: text; user-select: text; }
.hover-popup .ask-form {
  position: sticky; bottom: 0; margin: auto -26px 0 -12px; padding: 8px 12px 10px;
  background: #1e1e1e; border-top: 1px solid #3a3a3a;
}
.hover-popup .hp-close {
  position: absolute; top: 4px; right: 4px; width: 20px; height: 20px; padding: 0; border: none;
  display: inline-flex; align-items: center; justify-content: center;
  background: transparent; color: #aaa; cursor: pointer;
}
.hover-popup .hp-close:hover { color: #fff; }
`;

export function createTranscriptPanel(cb: TranscriptPanelCallbacks): TranscriptPanel {
  const host = document.createElement('div');
  host.id = 'useful-subtitle-transcript';
  // 外側ホストにも最前面の z-index を置く。これが無いと再生本編で Prime Video の
  // プレイヤー（全面・高 z-index）に重なられ、履歴パネルが裏へ隠れてしまう。
  host.style.cssText = `position:fixed;inset:0 0 0 auto;pointer-events:none;z-index:${HOST_Z_INDEX};`;
  // 映像の上に重なる Prime Video と Netflix は見た目を変える（:host([data-site="prime"]) のスタイルが効く）。
  shieldFromNetflixPlayer(host);
  if (!isYouTube()) host.dataset.site = 'prime';
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = STYLES;
  shadow.appendChild(style);

  const panelHost = document.createElement('div');
  panelHost.className = 'host';
  const panel = document.createElement('div');
  panel.className = 'panel';
  // --- 履歴パネルのホバーで一時停止（字幕ホバーと同じ通知）---
  // 再生中は履歴が自動で流れて読みにくく、止まったカーソルの下を行が通り過ぎもするので、
  // パネルに乗せている間は止める。単語ポップアップはパネルの外（左側）に開くため、
  // 開いている間はパネルを出てもホバー継続とし、ポップアップが閉じた時点で終了を通知する。
  // カード直下のジャンプボタンへ移る間に再生が始まらないよう、両方を含む外枠で判定する。
  let inPanel = false;
  // 行の質問欄に入力中か。カーソルが外れても、書いている間は一時停止を続ける。
  let asking = false;
  const startAsking = (): void => {
    asking = true;
    cb.onAskStart?.();
  };
  const endAsking = (): void => {
    if (!asking) return;
    asking = false;
    // 欄の外を押して終えたときは再開しない（動画のクリックでの再生/停止と二重に切り替わるため）。
    if (!inPanel && !hoverPopup) cb.onHoverEnd?.({ resume: false });
  };
  // 別のウィンドウへ移っただけなら、戻ると入力欄に戻るので続きとみなす。
  const blurAsking = (): void => {
    if (document.hasFocus()) endAsking();
  };
  panelHost.addEventListener('mouseenter', () => {
    inPanel = true;
    cb.onHoverStart?.();
  });
  // パネルから外れた扱いにする。✕ や非表示でカーソルの下から消えたときは mouseleave が
  // 来ないことがあるので、隠す側からも呼んで一時停止が残らないようにする。
  const leavePanel = (): void => {
    if (!inPanel) return;
    inPanel = false;
    for (const { rm } of entriesById.values()) scheduleRowCancel(rm);
    if (!hoverPopup && !asking) cb.onHoverEnd?.({ resume: true });
  };
  panelHost.addEventListener('mouseleave', leavePanel);
  const header = document.createElement('div');
  header.className = 'header';
  const title = document.createElement('span');
  title.textContent = 'Transcript History';
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'x';
  closeButton.append(createCloseIcon(), document.createTextNode('Close'));
  closeButton.title = 'Close panel';
  // 履歴の削除とパネルを閉じる操作を、アイコン（ゴミ箱／バツ印）＋文字のボタンで区別する。
  const actions = document.createElement('span');
  actions.className = 'actions';
  if (cb.onClearHistory) {
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'clear';
    clearBtn.append(createTrashIcon(), document.createTextNode('Delete'));
    clearBtn.title = 'Delete all subtitle history';
    clearBtn.addEventListener('click', () => cb.onClearHistory?.());
    actions.append(clearBtn);
  }
  actions.append(closeButton);
  header.append(title, actions);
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
  const list = document.createElement('div');
  list.className = 'list';
  // 上へ遡って読んでいる間など、再生中の行が見えていないときに出す「再生中の行へ戻る」ボタン。
  const jumpButton = document.createElement('button');
  jumpButton.type = 'button';
  jumpButton.className = 'jump';
  jumpButton.title = 'Jump to the subtitle now playing';
  panel.append(header, searchBar, list);
  panelHost.append(panel, jumpButton);
  shadow.appendChild(panelHost);

  // 閉じている間の再表示ボタン。裏の要素を塞がないよう小さな正方形にし、
  // ドラッグで好きな位置へ動かせる（位置は chrome.storage に記憶する）。
  const reopen = document.createElement('button');
  reopen.type = 'button';
  reopen.className = 'reopen';
  reopen.textContent = '☰';
  reopen.title = 'Transcript を開く（ドラッグで移動）';
  reopen.setAttribute('aria-label', 'Open transcript');
  shadow.appendChild(reopen);
  // 動画を開いただけでは自動で開かず、再表示ボタン（☰）を押したときだけパネルを開く。
  panelHost.style.display = 'none';

  let open = false;
  const setVisible = (visible: boolean): void => {
    panelHost.style.display = visible ? '' : 'none';
    reopen.style.display = visible ? 'none' : '';
    if (!visible) leavePanel();
    syncTopOffset();
    updateJumpButton();
    if (!visible) clampReopen();
    if (open !== visible) {
      open = visible;
      cb.onOpenChange?.(visible);
    }
  };
  closeButton.addEventListener('click', () => setVisible(false));

  // 動かした位置（左上座標）。null なら既定の右上。
  let reopenPos: ReopenPosition | null = null;
  const applyReopenPos = (pos: ReopenPosition): void => {
    const size = reopen.getBoundingClientRect();
    const clamped = clampReopenPosition(pos, {
      width: size.width || REOPEN_SIZE,
      height: size.height || REOPEN_SIZE,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });
    reopenPos = clamped;
    reopen.style.left = `${clamped.left}px`;
    reopen.style.top = `${clamped.top}px`;
    reopen.style.right = 'auto';
  };
  // ウィンドウ縮小などで画面外へはみ出さないよう収め直す。
  const clampReopen = (): void => {
    if (reopenPos) applyReopenPos(reopenPos);
  };
  window.addEventListener('resize', clampReopen);
  void loadReopenPosition().then((pos) => {
    if (pos && !reopenPos) applyReopenPos(pos);
  });

  // 一定距離動いたらドラッグとみなし、離した直後のクリック（パネルを開く）は抑止する。
  let drag: { pointerId: number; startX: number; startY: number; offsetX: number; offsetY: number; moved: boolean } | null = null;
  let suppressClick = false;
  reopen.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const rect = reopen.getBoundingClientRect();
    drag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      moved: false,
    };
    reopen.setPointerCapture?.(e.pointerId);
  });
  reopen.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < DRAG_THRESHOLD_PX) return;
    drag.moved = true;
    reopen.classList.add('dragging');
    applyReopenPos({ left: e.clientX - drag.offsetX, top: e.clientY - drag.offsetY });
  });
  // pointercancel の後はクリックが来ないので、抑止フラグは pointerup のときだけ立てる。
  const endDrag = (e: PointerEvent, isClickNext: boolean): void => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (drag.moved) {
      suppressClick = isClickNext;
      reopen.classList.remove('dragging');
      if (reopenPos) saveReopenPosition(reopenPos);
    }
    reopen.releasePointerCapture?.(e.pointerId);
    drag = null;
  };
  reopen.addEventListener('pointerup', (e) => endDrag(e, true));
  reopen.addEventListener('pointercancel', (e) => endDrag(e, false));
  reopen.addEventListener('click', () => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    setVisible(true);
  });

  const jaById = new Map<number, HTMLDivElement>();
  /**
   * 行の単語以外ホバーで差し込む和訳＋解説の状態。seq は古い応答を捨てるための世代番号。
   * retryArmed はエラー後の再要求の許可。行を一度出る（mouseleave）まで再要求しない。
   */
  interface RowMeaning {
    el: HTMLDivElement | null;
    ask: AskBox | null;
    state: 'loading' | 'done' | 'error' | null;
    seq: number;
    retryArmed: boolean;
    /** 取得中だけ入る。結果が要らなくなったことを伝える（ほかに待つ表示が無ければ読み込みを止める）。 */
    release: (() => void) | null;
    /** 取得中に行を離れてから、読み込みを止めるまでの猶予。 */
    leaveTimer: ReturnType<typeof setTimeout> | undefined;
  }
  type RowItem = { entry: TranscriptEntry; row: HTMLDivElement; en: HTMLDivElement; ja: HTMLDivElement; rm: RowMeaning };
  const entriesById = new Map<number, RowItem>();
  // 行と videoTime の対応を追加順に保持する（現在行判定に使う）。
  const rows: { videoTime: number; el: HTMLDivElement; entry: TranscriptEntry }[] = [];

  /** リスト上でその行の前後にある字幕（時刻順）。ホバーした時点の並びで引く。 */
  const neighborsOf = (entry: TranscriptEntry): CaptionNeighbors =>
    pickNeighbors(
      rows.map((r) => ({ text: r.entry.english, videoTime: r.videoTime })),
      rows.findIndex((r) => r.entry === entry),
    );
  // いま .active が付いている行（無ければ null）。
  let activeRow: HTMLDivElement | null = null;
  // 再生時刻の読み取りと記録時刻のわずかなずれを吸収する許容誤差（秒）。
  const ACTIVE_EPSILON = 0.25;
  // 追従スクロールの状態。初期は追従ON。
  let following = true;
  // 直近で自前スクロールした後の scrollTop。scroll イベントがこの値なら自前由来とみなす。
  let lastAutoScrollTop = -1;

  // リスト最下部付近にいるか（8px の遊びを持たせる）。
  const isNearBottom = (): boolean =>
    list.scrollTop + list.clientHeight >= list.scrollHeight - 8;

  // アクティブ行がリストの可視範囲に重なっているか。
  const isActiveVisible = (): boolean => {
    if (!activeRow) return false;
    const r = activeRow.getBoundingClientRect();
    const c = list.getBoundingClientRect();
    return r.bottom > c.top && r.top < c.bottom;
  };

  // アクティブ行を可視範囲へスクロールし、自前スクロールとして記録する。
  const scrollActiveIntoView = (): void => {
    if (!activeRow) return;
    activeRow.scrollIntoView({ block: 'nearest' });
    lastAutoScrollTop = list.scrollTop;
  };

  // 再生中の行が見えていなければジャンプボタンを出し、矢印で上下どちらにあるかを示す。
  function updateJumpButton(): void {
    const dir = activeRow
      ? activeRowOffscreen(activeRow.getBoundingClientRect(), list.getBoundingClientRect())
      : null;
    jumpButton.classList.toggle('show', dir !== null);
    if (dir) jumpButton.textContent = `${dir === 'above' ? '↑' : '↓'} Now playing`;
  }
  jumpButton.addEventListener('click', () => {
    if (!activeRow) return;
    following = true; // 戻った後は再生に合わせて再び追従する
    activeRow.scrollIntoView({ block: 'center' });
    lastAutoScrollTop = list.scrollTop;
    updateJumpButton();
  });

  // 手動スクロールを検知して追従可否を更新する。自前スクロールの「こだま」は無視する。
  list.addEventListener('scroll', () => {
    following = nextFollowState({
      wasFollowing: following,
      isProgrammatic: list.scrollTop === lastAutoScrollTop,
      activeRowVisible: isActiveVisible(),
      nearBottom: isNearBottom(),
    });
    updateJumpButton();
  });

  // --- 単語のクリックで単語＋文の意味を 2 段で表示するポップアップ ---
  // 単語に乗せただけでは何もしない。
  // 上段＝単語の意味（onExplainWord）、下段＝その単語を含む字幕一文の意味（onExplain）。
  // 行の単語以外の場所に何ms乗せ続けたら、その行の和訳＋解説を出すか（通りがかりの表示を防ぐ）。
  const DWELL_MS = 1000;
  const CLOSE_GRACE_MS = 200; // 離れてから閉じるまでの猶予
  let hoverPopup: HTMLDivElement | null = null;
  let hoverRow: HTMLElement | null = null;
  // ポップアップが説明している単語の span（.popup-target でハイライトする）。
  let targetWord: HTMLElement | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  // 応答の競合ガード。開く/閉じる/別単語へ移るたびに増やし、古い応答を破棄する。
  let hoverSeq = 0;
  // 単語ごとに、開いた直後（スケルトン表示時）の高さで背を固定する。結果が届いても大きさは変えず、
  // 多いぶんはポップアップの中でスクロールする（背が伸び縮みすると中身や位置がずれるため）。0＝まだ測っていない。
  let hoverFixedHeight = 0;
  // ポップアップの中身。上は結果が届くたびに描き直し、質問欄は書きかけを消さないようそのまま残す。
  let hoverContent: HTMLDivElement | null = null;
  let hoverAsk: AskBox | null = null;
  // 質問のやり取りを始めたら true。答えを読めるよう、固定した背を画面の 6 割まで広げてよい。
  let hoverGrows = false;
  const ASK_MAX_HEIGHT_RATIO = 0.6;
  /** 質問を書いている・やり取りが出ている間は、カーソルが外れても閉じず、別の単語にも切り替えない。 */
  const isPinned = (): boolean => hoverAsk?.inUse() === true;

  const clearClose = (): void => {
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
  };
  const setTargetWord = (el: HTMLElement | null): void => {
    if (targetWord === el) return;
    targetWord?.classList.remove('popup-target');
    el?.classList.add('popup-target');
    targetWord = el;
  };
  const hideHoverPopup = (resume = true): void => {
    hoverRow = null;
    setTargetWord(null);
    clearClose();
    hoverSeq++; // 進行中の応答を無効化
    if (hoverPopup) {
      if (hoverPopup.contains(shadow.activeElement)) asking = false;
      hoverPopup.remove();
      hoverPopup = null;
      hoverContent = null;
      hoverAsk = null;
      hoverGrows = false;
      host.style.zIndex = String(HOST_Z_INDEX);
      // パネルの外で開いていたポップアップが閉じたら、そこでホバー終了（一時停止の解除）。
      if (!inPanel && !asking) cb.onHoverEnd?.({ resume });
    }
  };
  const scheduleClose = (): void => {
    clearClose();
    if (isPinned()) return;
    closeTimer = setTimeout(hideHoverPopup, CLOSE_GRACE_MS);
  };

  const positionHoverPopup = (anchor: HTMLElement): void => {
    if (!hoverPopup) return;
    const r = anchor.getBoundingClientRect();
    const margin = 8;
    const scrollTop = hoverPopup.scrollTop;
    // 単語を開いた直後（スケルトン表示時）に一度だけ測り、その高さ（画面に入る範囲）で固定する。
    if (hoverFixedHeight === 0) {
      hoverPopup.style.height = '';
      hoverFixedHeight = hoverPopup.offsetHeight || 0;
    } else if (hoverGrows) {
      hoverPopup.style.height = '';
      hoverFixedHeight = Math.max(
        hoverFixedHeight,
        Math.min(hoverPopup.offsetHeight, Math.round(window.innerHeight * ASK_MAX_HEIGHT_RATIO)),
      );
    }
    if (hoverFixedHeight > 0) {
      hoverPopup.style.height = `${Math.min(hoverFixedHeight, window.innerHeight - margin * 2)}px`;
    }
    const pw = hoverPopup.offsetWidth || 320;
    const ph = hoverPopup.offsetHeight || 0;
    // パネルは右端なのでカードは行の左側へ開く。入らなければ左端にクランプ。
    let left = r.left - pw - margin;
    if (left < margin) left = margin;
    const wanted = Math.max(margin, Math.min(r.top, window.innerHeight - ph - margin));
    // 動画上の字幕にかかるときは、字幕の上か下へずらす（字幕を読みながら解説を読めるように）。
    const { top, height } = avoidVertically(
      { left, top: wanted, width: pw, height: ph }, cb.getAvoidRect?.() ?? null, window.innerHeight, margin,
    );
    if (height !== ph) hoverPopup.style.height = `${height}px`;
    hoverPopup.style.left = `${left}px`;
    hoverPopup.style.top = `${top}px`;
    hoverPopup.scrollTop = scrollTop;
  };

  // 読み込み中のスケルトン。結果の典型的な文量（品詞 2 つ＋英語の定義、短めの説明、一文の和訳）で先に場所を取る。
  // 開いた時点のこの高さでポップアップの背を固定し（hoverFixedHeight）、結果のほうが多ければ中をスクロールさせる。
  // 多めに見込むと短い結果で下に余白が残るので、ふだん届く量よりやや少なめにしている。
  const HP_SKELETON_SENSES = 2;
  const HP_SKELETON_DEF_LINES = 1;
  const HP_SKELETON_EXPL_LINES = 4;
  const HP_SKELETON_TRANS_LINES = 1;
  const skelLines = (parent: HTMLElement, count: number, extraClass = ''): void => {
    for (let i = 0; i < count; i++) {
      const line = document.createElement('div');
      line.className = `hp-skel-line${extraClass ? ` ${extraClass}` : ''}`;
      parent.appendChild(line);
    }
  };
  const createHpSkeleton = (): HTMLDivElement => {
    const wrap = document.createElement('div');
    // 'hp-body loading' は従来の読み込み中表示と同じクラス（読み込み中かどうかの目印）。
    wrap.className = 'hp-body loading hp-skeleton';
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-label', 'Thinking…');
    return wrap;
  };

  // 単語セクションの中身（senses + 解説）を描画。loading=null、エラー=string、成功=オブジェクト。
  // --- 「ブラウザでログイン」（Claude サブスク接続の AUTH エラー） ---
  // ログイン依頼はパネル全体で1つだけ。待機中はどのボタンも待機表示にする。
  let loginPending: Promise<TranscriptLoginResult> | null = null;
  const startLogin = (): Promise<TranscriptLoginResult> => {
    if (!loginPending) {
      const p = cb.onLogin!().catch((): TranscriptLoginResult => ({
        ok: false,
        error: 'ログインできませんでした。もう一度お試しください。',
        retry: true,
      }));
      loginPending = p;
      void p.then(() => {
        if (loginPending === p) loginPending = null;
      });
    }
    return loginPending;
  };
  /** ログインで直るエラーなら、文言の下にボタンを置く。押すと onLogin（各表示のやり直し付き）を呼ぶ。 */
  const appendLoginButton = (host: HTMLElement, res: TranscriptError, onLogin: () => void): void => {
    if (!res.login || !cb.onLogin) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'login-btn';
    const waiting = loginPending !== null;
    btn.textContent = waiting ? 'ブラウザでログインを完了してください…' : 'ブラウザでログイン';
    btn.disabled = waiting;
    // 押下でフォーカスを奪わない。クリックが行のシークに伝わらないよう止める。
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      // ページの合成クリックや、表示の更新で外れた古いボタンからはログインを頼まない。
      if (!isUserClick(e) || !btn.isConnected) return;
      onLogin();
    });
    host.appendChild(btn);
  };
  /** ログイン失敗を、ボタン付きだったエラーの表示に反映する（押し直せる失敗ならボタンを残す）。 */
  const loginFailure = (r: { error: string; retry: boolean }): TranscriptError => ({ ok: false, error: r.error, login: r.retry });

  const renderWordBody = (host: HTMLDivElement, res: TranscriptWordMeaning | null, onLogin: () => void): void => {
    if (res === null) {
      // 結果と同じ並び（品詞の訳＋その下の英語の定義 → 説明）でスケルトンを置く。
      const wrap = createHpSkeleton();
      const senses = document.createElement('div');
      senses.className = 'hp-skel-senses';
      for (let i = 0; i < HP_SKELETON_SENSES; i++) {
        skelLines(senses, 1, 'hp-skel-gloss');
        for (let j = 0; j < HP_SKELETON_DEF_LINES; j++) {
          skelLines(senses, 1, j === HP_SKELETON_DEF_LINES - 1 ? 'hp-skel-def hp-skel-last' : 'hp-skel-def');
        }
      }
      const expl = document.createElement('div');
      expl.className = 'hp-expl';
      skelLines(expl, HP_SKELETON_EXPL_LINES);
      wrap.append(senses, expl);
      host.appendChild(wrap);
      return;
    }
    if (!res.ok) {
      const err = document.createElement('div');
      err.className = 'hp-body err';
      err.textContent = res.error;
      host.appendChild(err);
      appendLoginButton(host, res, onLogin);
      return;
    }
    if (res.senses.length > 0) {
      const senses = document.createElement('div');
      senses.className = 'hp-senses';
      for (const s of res.senses) {
        const pos = document.createElement('span');
        pos.className = 'hp-pos';
        pos.textContent = s.pos ?? '';
        const gloss = document.createElement('span');
        gloss.className = 'hp-gloss';
        gloss.textContent = s.gloss;
        senses.append(pos, gloss);
        if (s.definition) {
          const def = document.createElement('span');
          def.className = 'hp-def';
          def.lang = 'en';
          def.textContent = s.definition;
          senses.appendChild(def);
        }
      }
      host.appendChild(senses);
    }
    if (res.explanation) {
      const expl = document.createElement('div');
      expl.className = 'hp-expl';
      expl.textContent = res.explanation;
      host.appendChild(expl);
    }
  };

  // 文セクションの中身（和訳 + 解説）を描画。
  const renderSentenceBody = (host: HTMLDivElement, res: TranscriptMeaning | null, onLogin: () => void): void => {
    if (res === null) {
      // 結果と同じ並び（ラベル「和訳」→訳→解説）でスケルトンを置く。
      const wrap = createHpSkeleton();
      const label = document.createElement('div');
      label.className = 'hp-label';
      label.textContent = '和訳';
      const trans = document.createElement('div');
      trans.className = 'hp-trans';
      skelLines(trans, HP_SKELETON_TRANS_LINES);
      const expl = document.createElement('div');
      expl.className = 'hp-expl';
      skelLines(expl, HP_SKELETON_EXPL_LINES);
      wrap.append(label, trans, expl);
      host.appendChild(wrap);
      return;
    }
    if (!res.ok) {
      const err = document.createElement('div');
      err.className = 'hp-body err';
      err.textContent = res.error;
      host.appendChild(err);
      appendLoginButton(host, res, onLogin);
      return;
    }
    if (res.translation) {
      const label = document.createElement('div');
      label.className = 'hp-label';
      label.textContent = '和訳';
      const val = document.createElement('div');
      val.className = 'hp-trans';
      val.textContent = res.translation;
      host.append(label, val);
    }
    if (res.explanation) {
      const expl = document.createElement('div');
      expl.className = 'hp-expl';
      expl.textContent = res.explanation;
      host.appendChild(expl);
    }
  };

  /**
   * ホバー中の (word, sentence) ペアに対する 2 段ポップアップを描画する。
   * - 上段＝単語、下段＝文。どちらも null=ローディング、Object=結果。
   * - onExplainWord/onExplain が無いセクションは丸ごと省略する。
   */
  const renderHoverPopup = (
    word: string,
    wordRes: TranscriptWordMeaning | null,
    sentRes: TranscriptMeaning | null,
    info: TranscriptWordInfo | null,
    baseWord: BaseWord | null,
    onLogin: () => void,
  ): void => {
    if (!hoverContent) return;
    hoverContent.replaceChildren();

    if (cb.onExplainWord) {
      const sec = document.createElement('div');
      sec.className = 'hp-section';
      // 単語・🔊・IPA を 1 行に並べる（🔊 は常時、IPA は取得後のみ）。
      const line = document.createElement('div');
      line.className = 'hp-word-line';
      const head = document.createElement('div');
      head.className = 'hp-word-head';
      head.textContent = word;
      line.appendChild(head);
      if (cb.onPlayAudio) {
        const play = cb.onPlayAudio;
        const btn = createSpeakerButton('hp-audio-btn');
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          play(word, info?.audioUrl ?? null);
        });
        line.appendChild(btn);
      }
      const ipa = info?.ipa ? formatIpaForDisplay(info.ipa) : '';
      if (ipa) {
        const ipaEl = document.createElement('span');
        ipaEl.className = 'hp-ipa';
        ipaEl.textContent = ipa;
        line.appendChild(ipaEl);
      }
      // 変化形なら「→ 原形 🔊 発音記号」を続ける。文脈を読んだ解説の原形を、綴りから分かる原形より優先する。
      const verbBase = wordRes?.ok ? wordRes.verbBase : undefined;
      const base: BaseWord | undefined = verbBase
        ? baseWord ?? (info?.base?.word === verbBase ? info.base : { word: verbBase, ipa: null, audioUrl: null })
        : info?.base;
      if (base) {
        const baseEl = document.createElement('span');
        baseEl.className = 'hp-base';
        const arrow = document.createElement('span');
        arrow.className = 'hp-base-arrow';
        arrow.textContent = '→';
        const baseHead = document.createElement('span');
        baseHead.className = 'hp-word-head';
        baseHead.textContent = base.word;
        baseEl.append(arrow, baseHead);
        if (cb.onPlayAudio) {
          const play = cb.onPlayAudio;
          const btn = createSpeakerButton('hp-audio-btn');
          btn.title = '原形の発音を再生';
          btn.setAttribute('aria-label', '原形の発音を再生');
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            play(base.word, base.audioUrl);
          });
          baseEl.appendChild(btn);
        }
        const baseIpa = base.ipa ? formatIpaForDisplay(base.ipa) : '';
        if (baseIpa) {
          const ipaEl = document.createElement('span');
          ipaEl.className = 'hp-ipa';
          ipaEl.textContent = baseIpa;
          baseEl.appendChild(ipaEl);
        }
        const br = document.createElement('span');
        br.className = 'hp-base-break';
        line.append(br, baseEl);
      }
      // 字幕上のポップアップと同じく、Cambridge 英英辞典へのリンクを行の右端に置く。
      const link = document.createElement('a');
      link.className = 'hp-link';
      link.textContent = 'Cambridge ↗';
      link.title = 'Cambridge 英英辞典で開く';
      // 変化形（soiled → soil、went → go）なら原形のページへ。
      // Cambridge は strips を median へ転送するなど別の語へ飛ばすことがあるので、次に辞書を引けた見出し語を優先する。
      link.href = cambridgeUrl(base?.word ?? info?.headword ?? word);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      // 行クリック（シーク）などに伝わらないよう止める。既定動作（新しいタブ）は残す。
      link.addEventListener('click', (e) => e.stopPropagation());
      line.appendChild(link);
      sec.appendChild(line);
      renderWordBody(sec, wordRes, onLogin);
      hoverContent.appendChild(sec);
    }
    if (cb.onExplain) {
      const sec = document.createElement('div');
      sec.className = 'hp-section';
      renderSentenceBody(sec, sentRes, onLogin);
      hoverContent.appendChild(sec);
    }
  };

  // 同じ文の意味の取得中の要求。単語ポップアップと行の差し込み表示が同じ文を同時に
  // 求めても API へは1回だけ送る（background のキャッシュは完了後にしか効かないため）。
  // 決着（成功・失敗とも）したら外すので、以降の要求はキャッシュ側に任せる。
  // 前後の字幕が違えば別の要求（解説が変わりうる）なので、キーに含める。
  // 結果が要らなくなった側は release を呼ぶ。待つ表示が無くなったら読み込みを止める。
  interface Explaining { result: Promise<TranscriptMeaning>; users: number; stop: AbortController }
  const explainInFlight = new Map<string, Explaining>();
  const explainOnce = (sentence: string, neighbors: CaptionNeighbors): { result: Promise<TranscriptMeaning>; release: () => void } => {
    const key = JSON.stringify([sentence, neighbors.before ?? [], neighbors.after ?? []]);
    let p = explainInFlight.get(key);
    if (!p) {
      const stop = new AbortController();
      p = { result: cb.onExplain!(sentence, neighbors, stop.signal), users: 0, stop };
      explainInFlight.set(key, p);
      // 片付け用の then は失敗も受けるので、共有の promise から未処理の reject は出ない。
      const started = p;
      const forget = (): void => {
        if (explainInFlight.get(key) === started) explainInFlight.delete(key);
      };
      started.result.then(forget, forget);
    }
    const shared = p;
    shared.users++;
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      if (--shared.users > 0 || explainInFlight.get(key) !== shared) return;
      explainInFlight.delete(key); // 戻ってきたら新しく取り直す
      shared.stop.abort();
    };
    return { result: shared.result, release };
  };

  /**
   * ホバーポップアップを開く（または現在のポップアップを別単語に差し替える）。
   * 単語の意味と文の意味を並行取得し、それぞれの応答が来た順に該当セクションを更新する。
   * 行を跨いで単語移動した場合は hoverSeq で旧応答を破棄する。
   */
  const openHoverPopup = (
    row: HTMLElement, wordEl: HTMLElement, word: string, entry: TranscriptEntry, keepAsk = false,
  ): void => {
    if (!cb.onExplainWord && !cb.onExplain) return;
    const sentence = entry.english;
    const neighbors = neighborsOf(entry);
    clearClose();
    hoverRow = row;
    setTargetWord(wordEl);
    const seq = ++hoverSeq;
    hoverFixedHeight = 0; // 別の単語に切り替えたら、その単語のスケルトンの高さで測り直す。
    if (!hoverPopup) {
      hoverPopup = document.createElement('div');
      hoverPopup.className = 'hover-popup';
      // 動画上のポップアップと同じく、文字の選択をプレイヤーに止められないよう、外へ伝えない。
      for (const type of ['mousedown', 'pointerdown', 'click', 'dblclick', 'selectstart'] as const) {
        hoverPopup.addEventListener(type, (e) => e.stopPropagation());
      }
      hoverPopup.addEventListener('mouseenter', clearClose);
      hoverPopup.addEventListener('mouseleave', scheduleClose);
      hoverContent = document.createElement('div');
      hoverPopup.appendChild(hoverContent);
      shadow.appendChild(hoverPopup);
      host.style.zIndex = String(HOST_Z_INDEX + 1);
    }

    let wordRes: TranscriptWordMeaning | null = null;
    let sentRes: TranscriptMeaning | null = null;
    let info: TranscriptWordInfo | null = null;
    let baseWord: BaseWord | null = null;
    const login = (): void => {
      const pending = startLogin();
      rerender(); // ボタンを待機表示に
      void pending.then((r) => {
        if (seq !== hoverSeq || !hoverPopup) return; // 閉じた／別の単語へ移った
        if (r.ok) {
          openHoverPopup(row, wordEl, word, entry, true); // 同じ単語で取り直す（書きかけの質問は残す）
          return;
        }
        if (wordRes && !wordRes.ok && wordRes.login) wordRes = loginFailure(r);
        if (sentRes && !sentRes.ok && sentRes.login) sentRes = loginFailure(r);
        rerender();
      });
    };
    const rerender = (): void => {
      renderHoverPopup(word, wordRes, sentRes, info, baseWord, login);
      positionHoverPopup(row);
    };
    if (cb.onAsk && !keepAsk) {
      const onAsk = cb.onAsk;
      const popup = hoverPopup;
      const box = createAskBox({
        ask: (question, history) => {
          const explanation = [
            ...(wordRes?.ok ? [...wordRes.senses.map((s) => `${s.pos ?? ''} ${s.gloss}`.trim()), wordRes.explanation] : []),
            ...(sentRes?.ok ? [sentRes.translation, sentRes.explanation] : []),
          ].filter(Boolean).join('\n').slice(0, 2000);
          return onAsk({
            question, history, sentence, selection: word, neighbors, ...(explanation ? { explanation } : {}),
          });
        },
        onLogin: cb.onLogin ? startLogin : undefined,
        onFocus: startAsking,
        onBlur: blurAsking,
        onLayout: (turn) => {
          if (hoverAsk !== box) return; // 閉じた・別の単語へ移った後に届いた答え
          if (turn) hoverGrows = true;
          positionHoverPopup(row);
          // 最新の質問を上端に出し、答えを頭から読めるようにする。
          if (turn) popup.scrollTop = turn.offsetTop - 8;
        },
      });
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'hp-close';
      close.title = 'Close';
      close.setAttribute('aria-label', 'Close');
      close.append(createCloseIcon(12));
      close.addEventListener('click', (e) => {
        e.stopPropagation();
        hideHoverPopup();
      });
      hoverAsk = box;
      hoverGrows = false;
      popup.classList.add('has-ask');
      popup.replaceChildren(close, hoverContent!, box.el);
      popup.scrollTop = 0;
    }
    rerender();

    if (cb.onLookupWordInfo) {
      void cb.onLookupWordInfo(word).then(
        (res) => {
          if (seq !== hoverSeq || !hoverPopup) return;
          info = res;
          rerender();
        },
        () => {},
      );
    }

    if (cb.onExplainWord) {
      void cb.onExplainWord(word, sentence, neighbors).then((res) => {
        if (seq !== hoverSeq || !hoverPopup) return; // 別単語へ移った／閉じた
        wordRes = res;
        rerender();
        if (!res.ok || !res.verbBase || !cb.onLookupBaseWord) return;
        void cb.onLookupBaseWord(res.verbBase).then(
          (base) => {
            if (seq !== hoverSeq || !hoverPopup) return;
            baseWord = base;
            rerender();
          },
          () => {},
        );
      });
    }
    if (cb.onExplain) {
      // 単語はクリックして開いた解説なので、閉じても最後まで読み込む（release しない）。
      void explainOnce(sentence, neighbors).result.then((res) => {
        if (seq !== hoverSeq || !hoverPopup) return;
        sentRes = res;
        rerender();
      });
    }
  };

  const onHoverKeyDown = (e: KeyboardEvent): void => {
    // 質問を書いている途中の、日本語入力の変換を取り消す Esc では閉じない。
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') hideHoverPopup();
  };
  // 質問中のポップアップはカーソルが外れても残るので、外側を押したら閉じる。
  // 動画のクリックで再生/停止が二重に切り替わらないよう、再開はユーザーに委ねる。
  const onHoverMouseDown = (e: MouseEvent): void => {
    if (hoverPopup && isPinned() && !e.composedPath().includes(hoverPopup)) hideHoverPopup(false);
  };

  // --- 行の「単語以外の場所」へのホバーで、和訳＋解説を英文の下に差し込む ---
  // 単語の上は従来どおり単語ポップアップ。ここでは行の余白・語間・短い行の右側の空きなど
  // 単語以外に DWELL_MS 留まったときだけ発火し、出した表示は行から離れても残す。
  let rowDwellRow: HTMLDivElement | null = null;
  let rowDwellTimer: ReturnType<typeof setTimeout> | undefined;

  const clearRowDwell = (): void => {
    rowDwellRow = null;
    if (rowDwellTimer) {
      clearTimeout(rowDwellTimer);
      rowDwellTimer = undefined;
    }
  };

  /** 差し込み表示を取り除き、進行中の応答を無効化する（英文更新・全消去時）。 */
  const resetRowMeaning = (rm: RowMeaning): void => {
    rm.seq++;
    clearTimeout(rm.leaveTimer);
    rm.leaveTimer = undefined;
    rm.release?.();
    rm.release = null;
    if (rm.el?.contains(shadow.activeElement)) endAsking();
    rm.el?.remove();
    rm.el = null;
    rm.ask = null;
    rm.state = null;
  };

  /**
   * 取得中の行からカーソルが離れた。少し待っても戻らなければ読み込みを止め、行を元に戻す。
   * もう一度カーソルを置けば最初から取り直す。取得済み・エラーの表示は残す。
   */
  const scheduleRowCancel = (rm: RowMeaning): void => {
    if (rm.state !== 'loading') return;
    clearTimeout(rm.leaveTimer);
    rm.leaveTimer = setTimeout(() => {
      if (rm.state === 'loading') resetRowMeaning(rm);
    }, CLOSE_GRACE_MS);
  };

  /** 行の和訳＋解説の下に置く質問欄。 */
  const createRowAskBox = (item: RowItem, explanation: string): AskBox => {
    const onAsk = cb.onAsk!;
    const box = createAskBox({
      ask: (question, history) => onAsk({
        question, history, sentence: item.entry.english, neighbors: neighborsOf(item.entry),
        ...(explanation ? { explanation: explanation.slice(0, 2000) } : {}),
      }),
      onLogin: cb.onLogin ? startLogin : undefined,
      onFocus: startAsking,
      onBlur: blurAsking,
      onLayout: (turn) => turn?.scrollIntoView({ block: 'nearest' }),
    });
    // 行のクリック（その場面へ移動）に伝えない。
    box.el.addEventListener('click', (e) => e.stopPropagation());
    return box;
  };

  /** 差し込み表示の中身を描く。null=取得中、ok=false=エラー、ok=true=和訳＋解説。 */
  const renderRowMeaning = (item: RowItem, res: TranscriptMeaning | null): void => {
    const el = item.rm.el;
    if (!el) return;
    el.replaceChildren();
    if (res === null || !res.ok) {
      const body = document.createElement('div');
      body.className = res === null ? 'rm-body loading' : 'rm-body err';
      body.textContent = res === null ? 'Thinking…' : res.error;
      el.appendChild(body);
      if (res !== null) appendLoginButton(el, res, () => loginFromRow(item, res));
      return;
    }
    // デュアル字幕の和訳が既に行に出ていれば、和訳は重ねず解説だけを足す。
    if (res.translation && !item.ja.textContent) {
      const trans = document.createElement('div');
      trans.className = 'rm-trans';
      trans.textContent = res.translation;
      el.appendChild(trans);
    }
    if (res.explanation) {
      const expl = document.createElement('div');
      expl.className = 'rm-expl';
      expl.textContent = res.explanation;
      el.appendChild(expl);
    }
    if (cb.onAsk) {
      item.rm.ask = createRowAskBox(item, [res.translation, res.explanation].filter(Boolean).join('\n'));
      el.appendChild(item.rm.ask.el);
    }
    // 描くものが無ければ空の枠を残さない（state は done のままなので再要求もしない）。
    if (!el.firstChild) {
      el.remove();
      item.rm.el = null;
    }
  };

  /** 行の解説の「ブラウザでログイン」。成功したらその行の和訳＋解説を取り直す。 */
  const loginFromRow = (item: RowItem, res: TranscriptError): void => {
    const pending = startLogin();
    const seq = item.rm.seq;
    renderRowMeaning(item, res); // ボタンを待機表示に
    void pending.then((r) => {
      if (seq !== item.rm.seq || item.rm.state !== 'error') return; // 英文更新・全消去・取り直し済み
      if (r.ok) openRowMeaning(item);
      else renderRowMeaning(item, loginFailure(r));
    });
  };

  /** 行の英文の和訳＋解説を取得して差し込む。取得中・取得済みの行では何もしない。 */
  const openRowMeaning = (item: RowItem): void => {
    if (!cb.onExplain) return;
    const { rm } = item;
    if (rm.state === 'loading' || rm.state === 'done') return;
    rm.el?.remove(); // 前回のエラー表示を作り直す
    const el = document.createElement('div');
    el.className = 'row-meaning';
    item.row.appendChild(el);
    rm.el = el;
    rm.state = 'loading';
    // ドウェル発火時はカーソルが行の中にいる。エラーになっても、行を一度出るまでは
    // 再要求しない（エラーを読む間の小さな動きで AI 呼び出しが連発しないように）。
    rm.retryArmed = false;
    const seq = ++rm.seq;
    // 追従中の最下行が伸びたら、伸びた分も見えるよう最下部へ送る。
    const settle = (res: TranscriptMeaning | null): void => {
      renderRowMeaning(item, res);
      if (rows[rows.length - 1]?.el === item.row) followBottom();
    };
    settle(null);
    const { result, release } = explainOnce(item.entry.english, neighborsOf(item.entry));
    rm.release = release;
    void result.then(
      (res) => {
        if (seq !== rm.seq) return; // 英文更新・全消去・カーソルが離れたことで無効化済み
        rm.release = null;
        rm.state = res.ok ? 'done' : 'error';
        settle(res);
      },
      () => {
        if (seq !== rm.seq) return;
        rm.release = null;
        rm.state = 'error';
        settle({ ok: false, error: '和訳を取得できませんでした。' });
      },
    );
  };

  function append(entry: TranscriptEntry): void {
    const existing = entriesById.get(entry.id);
    if (existing) {
      if (existing.entry.english === entry.english) return;
      if (hoverRow === existing.row) hideHoverPopup();
      // 英文が変わったので、差し込み済みの和訳＋解説と待機中の行ドウェルは古くなる。
      resetRowMeaning(existing.rm);
      if (rowDwellRow === existing.row) clearRowDwell();
      existing.entry.english = entry.english;
      renderWords(existing.entry, existing.row, existing.en);
      jaById.get(entry.id)!.textContent = '';
      followBottom();
      if (searchInput.value.trim()) recomputeSearch(false);
      return;
    }
    entry = { ...entry };
    const row = document.createElement('div');
    row.className = 'row';
    row.addEventListener('click', () => cb.onSeek(entry.videoTime));
    // 行から完全に出たら、行のドウェルを取り消してポップアップを閉じる（隣の行の単語へ移ったときは残す）。
    // 行を出たらエラー後の再要求を許可する（戻ってきてマウスを動かせば取り直す）。
    row.addEventListener('mouseleave', () => {
      clearRowDwell();
      scheduleClose();
      const item = entriesById.get(entry.id);
      if (item) {
        item.rm.retryArmed = true;
        scheduleRowCancel(item.rm);
      }
    });
    row.addEventListener('mouseenter', () => clearTimeout(entriesById.get(entry.id)?.rm.leaveTimer));
    // 単語以外（語間・余白・行末の空き・和訳欄）でマウスを動かしたら行のドウェルを始める。
    // 単語に入ったら取り消す（単語の上は単語ポップアップの担当）。
    // mouseover ではなく mousemove を使うのは、再生中の自動スクロールで止まったカーソルの
    // 下を行が流れると、ブラウザがマウスを動かさなくても mouseover を出し、流れてきた行ごとに
    // ドウェルが始まって AI 呼び出しが連発するため。実際にマウスを動かしたときだけ発火させる。
    row.addEventListener('mousemove', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('.word')) {
        if (rowDwellRow === row) clearRowDwell();
        return;
      }
      if (!cb.onExplain || rowDwellRow === row) return;
      // 取得中・取得済みの行、行を出ていないエラー行ではドウェル自体を始めない。
      const rm = entriesById.get(entry.id)?.rm;
      if (rm && (rm.state === 'loading' || rm.state === 'done' || (rm.state === 'error' && !rm.retryArmed))) return;
      clearRowDwell();
      rowDwellRow = row;
      rowDwellTimer = setTimeout(() => {
        rowDwellRow = null;
        rowDwellTimer = undefined;
        const item = entriesById.get(entry.id);
        if (item) openRowMeaning(item);
      }, DWELL_MS);
    });
    const en = document.createElement('div');
    en.className = 'en';
    const ja = document.createElement('div');
    ja.className = 'ja';

    entriesById.set(entry.id, { entry, row, en, ja, rm: { el: null, ask: null, state: null, seq: 0, retryArmed: false, release: null, leaveTimer: undefined } });
    renderWords(entry, row, en);

    row.append(en, ja);
    jaById.set(entry.id, ja);
    // 行は動画の時刻順に並べる。先へ飛ばした後に戻って見た字幕は、後から記録されても
    // 時刻どおりの位置（途中）へ入る。同じ時刻なら後から来た行を後ろに置く。
    const index = rows.findIndex((r) => r.videoTime > entry.videoTime);
    if (index === -1) {
      list.appendChild(row);
      rows.push({ videoTime: entry.videoTime, el: row, entry });
      followBottom();
    } else {
      // 途中への挿入は最下部へ送らない（アクティブ行への追従は updateActiveByTime が行う）。
      list.insertBefore(row, rows[index].el);
      rows.splice(index, 0, { videoTime: entry.videoTime, el: row, entry });
    }
    if (searchInput.value.trim()) recomputeSearch(false);
  }

  function renderWords(entry: TranscriptEntry, row: HTMLDivElement, en: HTMLDivElement): void {
    en.replaceChildren();
    // 単語ごとに span を起こし、クリックした単語の意味をポップアップで出す。乗せただけでは出さない。
    for (const tok of tokenizeLine(entry.english)) {
      if (!tok.isWord) {
        en.appendChild(document.createTextNode(tok.text));
        continue;
      }
      const wspan = document.createElement('span');
      wspan.className = 'word';
      wspan.textContent = tok.text;
      // 表示中のポップアップへカーソルを運ぶ途中で隣の行の単語を通っても、閉じないようにする。
      wspan.addEventListener('mouseenter', clearClose);
      wspan.addEventListener('click', (e) => {
        if (!cb.onWordClick && !cb.onExplainWord && !cb.onExplain) return;
        // 行へ伝えると seekVideo が再生を再開してしまう。
        e.stopPropagation();
        clearClose();
        // すでにこの単語を表示しているときは、取り直さずそのまま残す。
        if (!isPinned() && !(hoverPopup && targetWord === wspan)) openHoverPopup(row, wspan, tok.text, entry);
        cb.onWordClick?.();
      });
      en.appendChild(wspan);
    }
  }

  // --- 字幕履歴の検索 ---
  // 一致は「行（rows の並び）× その行の .en 内の位置」。塗りは CSS Custom Highlight API で行い、
  // 単語 span の DOM は変えない（ホバー解説の仕掛けをそのまま使えるように）。
  let searchMatches: SearchMatch[] = [];
  let searchIndex = -1;
  const highlights = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights;
  const HighlightCtor = (globalThis as { Highlight?: new () => { add(range: AbstractRange): unknown } }).Highlight;

  const enOf = (el: HTMLDivElement): HTMLElement | null => el.querySelector<HTMLElement>('.en');

  /**
   * .en 内の英文の位置 [start, end) を、テキストノードをたどって StaticRange にする。
   * 生きた Range は DOM が変わるたびに更新され続けるので、一致が多いときに重くならないよう StaticRange を使う。
   */
  const rangeIn = (en: HTMLElement, start: number, end: number): StaticRange | null => {
    const walker = document.createTreeWalker(en, NodeFilter.SHOW_TEXT);
    let startContainer: Text | null = null;
    let startOffset = 0;
    let pos = 0;
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const len = node.data.length;
      if (!startContainer && start < pos + len) {
        startContainer = node;
        startOffset = start - pos;
      }
      if (startContainer && end <= pos + len) {
        return new StaticRange({ startContainer, startOffset, endContainer: node, endOffset: end - pos });
      }
      pos += len;
    }
    return null;
  };

  const paintSearch = (): void => {
    if (!highlights || !HighlightCtor || typeof StaticRange === 'undefined') return;
    const hit: StaticRange[] = [];
    const current: StaticRange[] = [];
    searchMatches.forEach((m, i) => {
      const en = rows[m.row] ? enOf(rows[m.row].el) : null;
      const r = en ? rangeIn(en, m.start, m.end) : null;
      if (r) (i === searchIndex ? current : hit).push(r);
    });
    // 一致が多い（短い語で長い履歴を検索した）ときに引数の上限を超えないよう、展開せず 1 つずつ加える。
    const hitHl = new HighlightCtor();
    for (const r of hit) hitHl.add(r);
    const currentHl = new HighlightCtor();
    for (const r of current) currentHl.add(r);
    highlights.set('us-search-hit', hitHl);
    highlights.set('us-search-current', currentHl);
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
    lastAutoScrollTop = list.scrollTop;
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
    } else if (!prev) {
      // 未選択（0件だった・全消去の後など）から一致が出たら、入力時と同じく一番新しい一致を選ぶ。
      searchIndex = searchMatches.length - 1;
    } else {
      const same = searchMatches.findIndex((m) => rows[m.row].el === prevEl && m.start === prev.start);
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
    // 日本語入力の変換中の Enter（確定）・Esc（取り消し）は検索の操作にしない。
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      stepSearch(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      hideHoverPopup();
      clearSearch();
    }
  });
  // 移動ボタンの後も入力欄にフォーカスを戻す（ボタンに残るとキーがサイトのショートカットへ届く）。
  prevButton.addEventListener('click', () => {
    stepSearch(-1);
    searchInput.focus();
  });
  nextButton.addEventListener('click', () => {
    stepSearch(1);
    searchInput.focus();
  });
  clearSearchButton.addEventListener('click', () => {
    clearSearch();
    searchInput.focus();
  });
  updateSearchUi();

  function followBottom(): void {
    // 追従中のときだけ最下部へ送る（履歴を遡って読んでいる間は勝手に飛ばさない）。
    if (following) {
      list.scrollTop = list.scrollHeight;
      lastAutoScrollTop = list.scrollTop;
    }
  }

  function setTranslation(id: number, japanese: string, expectedEnglish?: string): void {
    if (expectedEnglish !== undefined && entriesById.get(id)?.entry.english !== expectedEnglish) return;
    const ja = jaById.get(id);
    if (ja) ja.textContent = japanese;
  }

  function updateActiveByTime(currentTime: number): void {
    // 「videoTime <= currentTime（+許容誤差）を満たす行のうち videoTime 最大の行」を現在行とする。
    // タイが出たら後から追加された行（id が後）を優先する（>= で上書き）。
    let next: HTMLDivElement | null = null;
    let bestTime = -Infinity;
    for (const r of rows) {
      if (r.videoTime <= currentTime + ACTIVE_EPSILON && r.videoTime >= bestTime) {
        bestTime = r.videoTime;
        next = r.el;
      }
    }
    if (next === activeRow) return;
    activeRow?.classList.remove('active');
    next?.classList.add('active');
    activeRow = next;
    if (following) scrollActiveIntoView();
    updateJumpButton();
  }

  // 履歴を全消去する（別作品・別エピソードへの切り替え時に呼ぶ）。行・対応表・
  // アクティブ行・追従状態を初期化し、開いていればホバーカードも閉じる。
  function clear(keep?: (entry: TranscriptEntry) => boolean): void {
    // 消える行を指したままのカードを残さない。作品の切り替え時なので一時停止は再開しない。
    hideHoverPopup(false);
    clearRowDwell();
    const kept = keep ? rows.filter((r) => keep(r.entry)) : [];
    const keptIds = new Set(kept.map((r) => r.entry.id));
    for (const [id, item] of entriesById) {
      if (keptIds.has(id)) continue;
      resetRowMeaning(item.rm); // 遅れた応答を無効化
      entriesById.delete(id);
      jaById.delete(id);
    }
    list.replaceChildren(...kept.map((r) => r.el));
    rows.splice(0, rows.length, ...kept);
    if (activeRow) activeRow.classList.remove('active');
    activeRow = null;
    following = true; // 新しい作品は最下部へ追従させる
    lastAutoScrollTop = -1;
    updateJumpButton();
    recomputeSearch(false);
  }

  // --- マウント & 全画面追従 ---
  // Prime Video は全画面時に「全画面要素とその子孫」しか描画しないため、
  // body 直下のままだと履歴パネルが見えなくなる。overlay と同じく全画面要素の
  // 中へ入れ直し、全画面の出入りに追従する。
  const attach = (): void => {
    const target = document.fullscreenElement ?? document.body;
    if (host.parentElement !== target) target.appendChild(host);
    syncTopOffset();
  };
  // YouTube は画面上部に固定ヘッダー（検索・通知ボタン等）があるため、
  // パネルと☰ボタンをその下から始めて、ヘッダーのボタンを塞がないようにする。
  // 全画面ではヘッダーが消えるので上端から使う。
  // Prime Video はプレイヤー右上に字幕・設定・全画面などのアイコンが、下にシークバーが並び、
  // 全画面でも出るため、常に上下を空けてその間に収める。
  const syncTopOffset = (): void => {
    let offset = PRIME_TOP_OFFSET_PX;
    let bottomOffset = PRIME_BOTTOM_OFFSET_PX;
    if (isYouTube()) {
      const masthead = document.fullscreenElement
        ? null
        : document.querySelector('#masthead-container');
      offset = masthead ? Math.round(masthead.getBoundingClientRect().bottom) : 0;
      bottomOffset = 0;
    }
    host.style.setProperty('--us-top-offset', `${Math.max(0, offset)}px`);
    host.style.setProperty('--us-bottom-offset', `${bottomOffset}px`);
  };
  const onFullscreenChange = (): void => attach();

  function destroy(): void {
    document.removeEventListener('fullscreenchange', onFullscreenChange, true);
    document.removeEventListener('keydown', onHoverKeyDown, true);
    document.removeEventListener('mousedown', onHoverMouseDown, true);
    window.removeEventListener('resize', clampReopen);
    window.removeEventListener('resize', syncTopOffset);
    hideHoverPopup(false);
    highlights?.delete('us-search-hit');
    highlights?.delete('us-search-current');
    host.remove();
    jaById.clear();
    clearRowDwell();
    for (const item of entriesById.values()) resetRowMeaning(item.rm); // 遅れた応答を無効化
    entriesById.clear();
  }

  document.addEventListener('fullscreenchange', onFullscreenChange, true);
  document.addEventListener('keydown', onHoverKeyDown, true);
  document.addEventListener('mousedown', onHoverMouseDown, true);
  window.addEventListener('resize', syncTopOffset);
  attach();
  const setPageVisible = (visible: boolean): void => {
    host.style.display = visible ? '' : 'none';
  };
  return {
    append,
    setTranslation,
    updateActiveByTime,
    clear,
    setVisible: setPageVisible,
    toggleOpen: () => setVisible(!open),
    pageUse: () => {
      const uses = [hoverAsk, ...[...entriesById.values()].map(({ rm }) => rm.ask)].map((box) => box?.use() ?? null);
      if (uses.includes('asking')) return 'asking';
      if (uses.includes('asked')) return 'asked';
      return hoverPopup || uses.includes('reading') || panelHost.matches(':hover') ? 'reading' : null;
    },
    occupiedRect: () => {
      if (!open || host.style.display === 'none' || !host.isConnected) return null;
      const r = panelHost.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? r : null;
    },
    destroy,
  };
}
