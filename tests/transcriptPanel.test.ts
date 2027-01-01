// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  activeRowOffscreen,
  avoidVertically,
  clampReopenPosition,
  createTranscriptPanel,
  nextFollowState,
  type TranscriptPanel,
  type TranscriptMeaning,
  type TranscriptWordMeaning,
} from '../src/content/transcriptPanel';
import { cambridgeUrl } from '../src/shared/dictionary';

// jsdom の合成クリックは isTrusted=false。既定は本物のクリック扱いにし、偽クリックのテストだけ false にする。
const userClick = vi.hoisted(() => ({ trusted: true }));
vi.mock('../src/content/userClick', () => ({ isUserClick: () => userClick.trusted }));
beforeEach(() => {
  userClick.trusted = true;
});

const HOST_ID = 'useful-subtitle-transcript';

it('updates a rolling row in place and uses the latest sentence for word explanations', async () => {
  vi.useFakeTimers();
  document.body.replaceChildren();
  const onSeek = vi.fn();
  const onExplain = vi.fn().mockResolvedValue({ ok: true, translation: 'おはよう', explanation: '説明' });
  const panel = createTranscriptPanel({ onSeek, onExplain });
  try {
    panel.append({ id: 1, english: 'Good', videoTime: 10 });
    const shadow = document.getElementById(HOST_ID)!.shadowRoot!;
    const row = shadow.querySelector<HTMLDivElement>('.row')!;
    panel.setTranslation(1, '途中の訳', 'Good');
    panel.append({ id: 1, english: 'Good morning', videoTime: 11 });
    expect(shadow.querySelectorAll('.row')).toHaveLength(1);
    expect(shadow.querySelector('.row')).toBe(row);
    expect(row.querySelector('.ja')!.textContent).toBe('');
    panel.setTranslation(1, '古い応答', 'Good');
    expect(row.querySelector('.ja')!.textContent).toBe('');
    wordsOf(row)[1].click();
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).toHaveBeenCalledWith('Good morning', {}, expect.any(AbortSignal));
    expect(shadow.querySelector('.hover-popup')!.textContent).toContain('おはよう');
    row.click();
    expect(onSeek).toHaveBeenCalledWith(10);
    panel.append({ id: 1, english: 'Good morning everyone', videoTime: 12 });
    expect(shadow.querySelector('.hover-popup')).toBeNull();
  } finally { panel.destroy(); vi.useRealTimers(); }
});

it('単語クリックで、リスト上の前後の字幕を解説に添える（文が字幕をまたぐとき用）', async () => {
  vi.useFakeTimers();
  document.body.replaceChildren();
  const onExplain = vi.fn().mockResolvedValue({ ok: true, translation: '訳', explanation: '説明' });
  const onExplainWord = vi.fn().mockResolvedValue({ ok: true, senses: [], explanation: '説明' });
  const panel = createTranscriptPanel({ onSeek: vi.fn(), onExplain, onExplainWord });
  try {
    panel.append({ id: 1, english: 'So, about dinner?', videoTime: 8 });
    panel.append({ id: 2, english: "I'm gonna take", videoTime: 10 });
    panel.append({ id: 3, english: 'a rain check on that.', videoTime: 12 });
    panel.append({ id: 4, english: 'Much later.', videoTime: 100 }); // 離れた字幕は渡さない
    const shadow = document.getElementById(HOST_ID)!.shadowRoot!;
    const row = shadow.querySelectorAll<HTMLDivElement>('.row')[1]!;
    wordsOf(row)[2].click();
    await vi.advanceTimersByTimeAsync(1000);
    const neighbors = { before: ['So, about dinner?'], after: ['a rain check on that.'] };
    expect(onExplainWord).toHaveBeenCalledWith('take', "I'm gonna take", neighbors);
    expect(onExplain).toHaveBeenCalledWith("I'm gonna take", neighbors, expect.any(AbortSignal));
  } finally { panel.destroy(); vi.useRealTimers(); }
});

/** 行内の単語 span を取得する（ホバー対象）。 */
function wordsOf(row: HTMLDivElement): HTMLSpanElement[] {
  return Array.from(row.querySelectorAll<HTMLSpanElement>('.en .word'));
}

/** jsdom には Fullscreen API が無いので fullscreenElement を差し替えてイベントを発火する。 */
function setFullscreen(el: Element | null): void {
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: el });
  document.dispatchEvent(new Event('fullscreenchange'));
}

describe('createTranscriptPanel — 全画面への追従', () => {
  let panel: TranscriptPanel | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });

  afterEach(() => {
    panel?.destroy();
    panel = null;
  });

  it('非全画面では document.body 直下にマウントされる', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    const host = document.getElementById(HOST_ID);
    expect(host?.parentElement).toBe(document.body);
  });

  it('全画面に入ると fullscreenElement の中へ移動する', () => {
    const player = document.createElement('div');
    player.id = 'player';
    document.body.appendChild(player);

    panel = createTranscriptPanel({ onSeek: () => {} });
    const host = document.getElementById(HOST_ID);
    expect(host?.parentElement).toBe(document.body);

    setFullscreen(player);
    expect(host?.parentElement).toBe(player);
  });

  it('全画面を抜けると document.body 直下へ戻る', () => {
    const player = document.createElement('div');
    document.body.appendChild(player);

    panel = createTranscriptPanel({ onSeek: () => {} });
    const host = document.getElementById(HOST_ID);

    setFullscreen(player);
    expect(host?.parentElement).toBe(player);

    setFullscreen(null);
    expect(host?.parentElement).toBe(document.body);
  });
});

describe('createTranscriptPanel — 重なり順（z-index）', () => {
  let panel: TranscriptPanel | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });

  afterEach(() => {
    panel?.destroy();
    panel = null;
  });

  // body に挿す外側ホスト自体に最前面の z-index が無いと、再生本編で
  // Prime Video のプレイヤーが全面に重なった際にパネルが裏へ隠れる。
  // overlay と同じ最前面値を外側ホストに持たせて、隠れないことを保証する。
  it('外側ホスト自体が最前面の z-index を持つ（再生プレイヤーに隠れない）', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    const host = document.getElementById(HOST_ID);
    expect(host?.style.zIndex).toBe('2147483000');
  });
});

describe('createTranscriptPanel — 現在再生行のハイライト', () => {
  let panel: TranscriptPanel | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });

  afterEach(() => {
    panel?.destroy();
    panel = null;
  });

  /** shadow DOM 内の行要素を取得する。 */
  function rowsOf(): HTMLDivElement[] {
    const host = document.getElementById(HOST_ID);
    return Array.from(host!.shadowRoot!.querySelectorAll<HTMLDivElement>('.row'));
  }

  /** videoTime の配列から行をまとめて追加する。 */
  function appendRows(p: TranscriptPanel, times: number[]): void {
    times.forEach((t, i) => p.append({ id: i + 1, english: `line ${i + 1}`, videoTime: t }));
  }

  /** active が付いている行のインデックス（無ければ -1）。 */
  function activeIndex(): number {
    return rowsOf().findIndex((r) => r.classList.contains('active'));
  }

  it('最初の行の videoTime より前の時刻ではどの行も active にならない', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    appendRows(panel, [10, 20, 30]);
    panel.updateActiveByTime(5);
    expect(activeIndex()).toBe(-1);
  });

  it('行と行の間の時刻では「videoTime が現在時刻以下で最大の行」が active になる', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    appendRows(panel, [10, 20, 30]);
    panel.updateActiveByTime(25);
    expect(activeIndex()).toBe(1);
  });

  it('ちょうど境界の時刻ではその行が active になる', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    appendRows(panel, [10, 20, 30]);
    panel.updateActiveByTime(20);
    expect(activeIndex()).toBe(1);
  });

  it('最後の行以降の時刻では最後の行が active になる', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    appendRows(panel, [10, 20, 30]);
    panel.updateActiveByTime(100);
    expect(activeIndex()).toBe(2);
  });

  it('巻き戻すと active が前の行へ戻り、active は常に1行だけ', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    appendRows(panel, [10, 20, 30]);
    panel.updateActiveByTime(100);
    expect(activeIndex()).toBe(2);

    panel.updateActiveByTime(15);
    expect(activeIndex()).toBe(0);
    expect(rowsOf().filter((r) => r.classList.contains('active'))).toHaveLength(1);
  });

  it('後から記録された早い時刻の行は時刻順の位置へ入り、その時刻で active になる', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    panel.append({ id: 1, english: 'intro', videoTime: 5 });
    panel.append({ id: 2, english: 'late', videoTime: 1200 });
    panel.append({ id: 3, english: 'skipped', videoTime: 10 });
    expect(rowsOf().map((r) => r.querySelector('.en')!.textContent)).toEqual(['intro', 'skipped', 'late']);
    panel.updateActiveByTime(11);
    expect(activeIndex()).toBe(1);
  });

  it('clear(keep) は残す行だけを時刻順のまま残し、消した行の和訳は後から届いても入らない', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    // 前の話（id 1〜3）の行の間に、新しい話（id 4・5）の行が時刻順で混ざっている。
    panel.append({ id: 1, english: 'old a', videoTime: 600 });
    panel.append({ id: 2, english: 'old b', videoTime: 640 });
    panel.append({ id: 3, english: 'old c', videoTime: 700 });
    panel.append({ id: 4, english: 'new a', videoTime: 610 });
    panel.append({ id: 5, english: 'new b', videoTime: 650 });
    panel.updateActiveByTime(645);
    expect(rowsOf()[activeIndex()].querySelector('.en')!.textContent).toBe('old b');

    panel.clear((entry) => entry.id > 3);
    expect(rowsOf().map((r) => r.querySelector('.en')!.textContent)).toEqual(['new a', 'new b']);
    expect(activeIndex()).toBe(-1); // 消えた行を active のまま持たない
    panel.updateActiveByTime(655);
    expect(activeIndex()).toBe(1);

    panel.setTranslation(2, '古い和訳');
    panel.setTranslation(5, '新しい和訳');
    expect(rowsOf()[1].querySelector('.ja')!.textContent).toBe('新しい和訳');
    // 消した行と同じ ID が来ても、新しい行として入る（古い行の名残が無い）。
    panel.append({ id: 2, english: 'again', videoTime: 620 });
    expect(rowsOf().map((r) => r.querySelector('.en')!.textContent)).toEqual(['new a', 'again', 'new b']);
  });

  it('履歴が空でも updateActiveByTime は何もせず例外を出さない', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    expect(() => panel!.updateActiveByTime(50)).not.toThrow();
    expect(activeIndex()).toBe(-1);
  });
});

describe('activeRowOffscreen — 再生中の行が見えているかの判定', () => {
  const list = { top: 100, bottom: 500 };
  it('可視範囲に重なっていれば null', () => {
    expect(activeRowOffscreen({ top: 200, bottom: 240 }, list)).toBeNull();
    expect(activeRowOffscreen({ top: 80, bottom: 120 }, list)).toBeNull();
  });
  it('上に外れていれば above、下に外れていれば below', () => {
    expect(activeRowOffscreen({ top: 40, bottom: 100 }, list)).toBe('above');
    expect(activeRowOffscreen({ top: 500, bottom: 540 }, list)).toBe('below');
  });
  it('リストの高さが 0（閉じている・レイアウト前）なら判定せず null', () => {
    expect(activeRowOffscreen({ top: 900, bottom: 940 }, { top: 0, bottom: 0 })).toBeNull();
  });
});

describe('createTranscriptPanel — 再生中の行へ戻るジャンプボタン', () => {
  let panel: TranscriptPanel | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });

  afterEach(() => {
    panel?.destroy();
    panel = null;
  });

  function shadow(): ShadowRoot {
    return document.getElementById(HOST_ID)!.shadowRoot!;
  }

  /** リストと各行の位置を差し替える（jsdom はレイアウトを持たないため）。 */
  function layout(rowTops: number[], listTop: number, listBottom: number): void {
    const list = shadow().querySelector<HTMLDivElement>('.list')!;
    list.getBoundingClientRect = () => ({ top: listTop, bottom: listBottom } as DOMRect);
    shadow().querySelectorAll<HTMLDivElement>('.row').forEach((r, i) => {
      r.getBoundingClientRect = () => ({ top: rowTops[i], bottom: rowTops[i] + 40 } as DOMRect);
    });
  }

  function jump(): HTMLButtonElement {
    return shadow().querySelector<HTMLButtonElement>('.jump')!;
  }

  it('再生中の行が見えていればボタンは出ない', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    [10, 20, 30].forEach((t, i) => panel!.append({ id: i + 1, english: `line ${i + 1}`, videoTime: t }));
    layout([100, 140, 180], 100, 500);
    panel.updateActiveByTime(25);
    expect(jump().classList.contains('show')).toBe(false);
  });

  it('上へスクロールして再生中の行が下に外れるとボタンが出て、押すと戻ってボタンが消える', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    [10, 20, 30].forEach((t, i) => panel!.append({ id: i + 1, english: `line ${i + 1}`, videoTime: t }));
    panel.updateActiveByTime(35);
    const rows = shadow().querySelectorAll<HTMLDivElement>('.row');
    const list = shadow().querySelector<HTMLDivElement>('.list')!;

    // 手動スクロールで再生中の行（3行目）がリストの下へ外れた状態。
    layout([100, 140, 600], 100, 500);
    list.scrollTop = 7;
    list.dispatchEvent(new Event('scroll'));
    expect(jump().classList.contains('show')).toBe(true);
    expect(jump().textContent).toContain('↓');

    const spy = vi.fn(() => layout([-400, -360, 300], 100, 500));
    rows[2].scrollIntoView = spy;
    jump().click();
    expect(spy).toHaveBeenCalledWith({ block: 'center' });
    expect(jump().classList.contains('show')).toBe(false);
  });

  it('ボタンは字幕のカードの中ではなく、カードの直後（外側）に置く', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    expect(jump().closest('.panel')).toBeNull();
    expect(jump().previousElementSibling).toBe(shadow().querySelector('.panel'));
  });

  it('再生中の行が上に外れていると ↑ を出す', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    [10, 20, 30].forEach((t, i) => panel!.append({ id: i + 1, english: `line ${i + 1}`, videoTime: t }));
    layout([0, 140, 180], 100, 500);
    panel.updateActiveByTime(12);
    expect(jump().classList.contains('show')).toBe(true);
    expect(jump().textContent).toContain('↑');
  });

  it('clear() でボタンは消える', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    [10, 20].forEach((t, i) => panel!.append({ id: i + 1, english: `line ${i + 1}`, videoTime: t }));
    layout([0, 600], 100, 500);
    panel.updateActiveByTime(25);
    expect(jump().classList.contains('show')).toBe(true);
    panel.clear();
    expect(jump().classList.contains('show')).toBe(false);
  });
});

describe('nextFollowState — 追従可否の判定', () => {
  it('プログラム由来のスクロールは無視し、直前の追従状態を保つ', () => {
    expect(
      nextFollowState({ wasFollowing: true, isProgrammatic: true, activeRowVisible: false, nearBottom: false }),
    ).toBe(true);
    expect(
      nextFollowState({ wasFollowing: false, isProgrammatic: true, activeRowVisible: true, nearBottom: true }),
    ).toBe(false);
  });

  it('手動スクロール時はアクティブ行が見えていれば追従を再開する', () => {
    expect(
      nextFollowState({ wasFollowing: false, isProgrammatic: false, activeRowVisible: true, nearBottom: false }),
    ).toBe(true);
  });

  it('手動スクロール時は最下部付近なら追従を再開する', () => {
    expect(
      nextFollowState({ wasFollowing: false, isProgrammatic: false, activeRowVisible: false, nearBottom: true }),
    ).toBe(true);
  });

  it('手動スクロールでアクティブ行が見えず最下部でもなければ追従を止める', () => {
    expect(
      nextFollowState({ wasFollowing: true, isProgrammatic: false, activeRowVisible: false, nearBottom: false }),
    ).toBe(false);
  });
});

describe('createTranscriptPanel — クリックでシーク', () => {
  let panel: TranscriptPanel | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });

  afterEach(() => {
    vi.useRealTimers();
    panel?.destroy();
    panel = null;
  });

  function rowsOf(): HTMLDivElement[] {
    const host = document.getElementById(HOST_ID);
    return Array.from(host!.shadowRoot!.querySelectorAll<HTMLDivElement>('.row'));
  }
  function popup(): HTMLDivElement | null {
    const host = document.getElementById(HOST_ID);
    return host!.shadowRoot!.querySelector<HTMLDivElement>('.hover-popup');
  }

  it('行をクリックするとその行の videoTime で onSeek が呼ばれる', () => {
    const seeks: number[] = [];
    panel = createTranscriptPanel({ onSeek: (t) => seeks.push(t) });
    panel.append({ id: 1, english: 'Hello there', videoTime: 42 });
    rowsOf()[0].click();
    expect(seeks).toEqual([42]);
  });

  it('onExplain 未指定（ホバー機能オフ相当）でもクリックでシークできる', () => {
    const seeks: number[] = [];
    panel = createTranscriptPanel({ onSeek: (t) => seeks.push(t) });
    panel.append({ id: 1, english: 'A', videoTime: 1 });
    panel.append({ id: 2, english: 'B', videoTime: 2 });
    rowsOf()[1].click();
    expect(seeks).toEqual([2]);
  });

  it('ポップアップが出た後でも行のクリックでシークできる（回帰）', async () => {
    vi.useFakeTimers();
    const seeks: number[] = [];
    panel = createTranscriptPanel({
      onSeek: (t) => seeks.push(t),
      onExplain: async () => ({ ok: true, translation: 'x', explanation: 'y' }),
    });
    panel.append({ id: 1, english: 'Hello', videoTime: 7 });
    const row = rowsOf()[0];

    wordsOf(row)[0].click();
    await vi.advanceTimersByTimeAsync(1000);
    expect(popup()).not.toBeNull(); // ポップアップが出ている状態でも…

    row.click(); // …クリックはちゃんとシークする
    expect(seeks).toEqual([7]);
  });

  it('onWordClick 指定時は単語クリックでシークせず onWordClick だけ呼ぶ', () => {
    const seeks: number[] = [];
    const onWordClick = vi.fn();
    panel = createTranscriptPanel({ onSeek: (t) => seeks.push(t), onWordClick });
    panel.append({ id: 1, english: 'Hello there', videoTime: 7 });

    wordsOf(rowsOf()[0])[0].click();

    expect(onWordClick).toHaveBeenCalledTimes(1);
    expect(seeks).toEqual([]);
  });

  it('onWordClick 指定時も単語以外の行クリックはシークする', () => {
    const seeks: number[] = [];
    const onWordClick = vi.fn();
    panel = createTranscriptPanel({ onSeek: (t) => seeks.push(t), onWordClick });
    panel.append({ id: 1, english: 'Hello there', videoTime: 7 });

    rowsOf()[0].click();

    expect(onWordClick).not.toHaveBeenCalled();
    expect(seeks).toEqual([7]);
  });

  it('onWordClick 未指定なら単語クリックも行クリックと同じくシークする', () => {
    const seeks: number[] = [];
    panel = createTranscriptPanel({ onSeek: (t) => seeks.push(t) });
    panel.append({ id: 1, english: 'Hello there', videoTime: 7 });

    wordsOf(rowsOf()[0])[0].click();

    expect(seeks).toEqual([7]);
  });
});

describe('createTranscriptPanel — 単語クリックで2段ポップアップ（上=単語 / 下=文）', () => {
  let panel: TranscriptPanel | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    panel?.destroy();
    panel = null;
  });

  function rowsOf(): HTMLDivElement[] {
    const host = document.getElementById(HOST_ID);
    return Array.from(host!.shadowRoot!.querySelectorAll<HTMLDivElement>('.row'));
  }
  function popup(): HTMLDivElement | null {
    const host = document.getElementById(HOST_ID);
    return host!.shadowRoot!.querySelector<HTMLDivElement>('.hover-popup');
  }

  it('英文は単語ごとの .word span に分解される（記号は分解しない）', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    panel.append({ id: 1, english: "Break a leg, friend!", videoTime: 1 });
    const ws = wordsOf(rowsOf()[0]).map((s) => s.textContent);
    expect(ws).toEqual(['Break', 'a', 'leg', 'friend']);
  });

  it('単語ポップアップの単語の横に 🔊 と発音記号が出て、🔊 で発音を再生する', async () => {
    const plays: Array<[string, string | null]> = [];
    const lookups: string[] = [];
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({ ok: true, senses: [], explanation: '' }),
      onLookupWordInfo: async (w) => {
        lookups.push(w);
        return { ipa: 'breɪk', audioUrl: 'https://x/break.mp3' };
      },
      onPlayAudio: (w, url) => plays.push([w, url]),
    });
    panel.append({ id: 1, english: 'Break a leg!', videoTime: 1 });
    wordsOf(rowsOf()[0])[0].click();
    await vi.advanceTimersByTimeAsync(1000);

    expect(lookups).toEqual(['Break']);
    const p = popup()!;
    expect(p.querySelector('.hp-word-head')?.textContent).toBe('Break');
    expect(p.querySelector('.hp-ipa')?.textContent).toBe('/breɪk/');
    const btn = p.querySelector<HTMLButtonElement>('.hp-audio-btn');
    expect(btn).not.toBeNull();
    // 絵文字ではなく SVG アイコン。読み上げ用のラベルを持つ。
    expect(btn!.querySelector('svg')).not.toBeNull();
    expect(btn!.textContent).toBe('');
    expect(btn!.getAttribute('aria-label')).toBe('発音を再生');
    btn!.click();
    expect(plays).toEqual([['Break', 'https://x/break.mp3']]);
  });

  it("字幕リストの traipsin' は1語で出て、リンクは traipsing のページに向く", async () => {
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({ ok: true, senses: [], explanation: '' }),
    });
    panel.append({ id: 1, english: "traipsin' around", videoTime: 1 });
    const word = wordsOf(rowsOf()[0])[0];
    expect(word.textContent).toBe("traipsin'");
    word.click();
    await vi.advanceTimersByTimeAsync(1000);
    expect(popup()!.querySelector<HTMLAnchorElement>('a.hp-link')!.href).toMatch(/\/english\/traipsing$/);
  });

  it('単語ポップアップに単語の Cambridge 英英辞典へのリンクが新しいタブで開く形で出る', async () => {
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({ ok: true, senses: [], explanation: '' }),
    });
    panel.append({ id: 1, english: 'Break a leg!', videoTime: 1 });
    wordsOf(rowsOf()[0])[0].click();
    await vi.advanceTimersByTimeAsync(1000);

    const link = popup()!.querySelector<HTMLAnchorElement>('.hp-word-line a.hp-link');
    expect(link).not.toBeNull();
    expect(link!.href).toBe(cambridgeUrl('Break'));
    expect(link!.target).toBe('_blank');
    expect(link!.rel).toBe('noopener noreferrer');
  });

  it('発音情報で見出し語が返れば（strips → strip）、Cambridge のリンクをその語のページに向ける', async () => {
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({ ok: true, senses: [], explanation: '' }),
      onLookupWordInfo: async () => ({ ipa: 'strɪp', audioUrl: 'https://x/strip.mp3', headword: 'strip' }),
    });
    panel.append({ id: 1, english: 'Follow the strips back.', videoTime: 1 });
    wordsOf(rowsOf()[0])[2].click();
    await vi.advanceTimersByTimeAsync(1000);

    const link = popup()!.querySelector<HTMLAnchorElement>('.hp-word-line a.hp-link');
    expect(link!.href).toBe(cambridgeUrl('strip'));
  });

  it('変化形では「→ 原形」と原形の🔊を並べ、元の形の🔊も残してリンクを原形に向ける（went → go）', async () => {
    const plays: Array<[string, string | null]> = [];
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({ ok: true, senses: [], explanation: '', verbBase: 'go' }),
      onLookupWordInfo: async () => ({ ipa: 'went', audioUrl: 'https://x/went.mp3' }),
      onLookupBaseWord: async (word) => ({ word, ipa: 'ɡoʊ', audioUrl: 'https://x/go.mp3' }),
      onPlayAudio: (w, url) => plays.push([w, url]),
    });
    panel.append({ id: 1, english: 'We went home.', videoTime: 1 });
    wordsOf(rowsOf()[0])[1].click();
    await vi.advanceTimersByTimeAsync(1000);

    expect(popup()!.querySelector('.hp-base')!.textContent).toBe('→go/ɡoʊ/');
    for (const b of popup()!.querySelectorAll<HTMLButtonElement>('.hp-audio-btn')) b.click();
    expect(plays).toEqual([['went', 'https://x/went.mp3'], ['go', 'https://x/go.mp3']]);
    expect(popup()!.querySelector<HTMLAnchorElement>('a.hp-link')!.href).toBe(cambridgeUrl('go'));
  });

  it('発音情報の取得前でも 🔊 は出ていて、押すと音源 null で再生を依頼する', async () => {
    const plays: Array<[string, string | null]> = [];
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({ ok: true, senses: [], explanation: '' }),
      onLookupWordInfo: () => new Promise(() => {}),
      onPlayAudio: (w, url) => plays.push([w, url]),
    });
    panel.append({ id: 1, english: 'Break a leg!', videoTime: 1 });
    wordsOf(rowsOf()[0])[0].click();
    await vi.advanceTimersByTimeAsync(1000);

    expect(popup()!.querySelector('.hp-ipa')).toBeNull();
    popup()!.querySelector<HTMLButtonElement>('.hp-audio-btn')!.click();
    expect(plays).toEqual([['Break', null]]);
  });

  it('単語をクリックすると待たずにポップアップが出て、待ち時間が過ぎても取り直さない', async () => {
    const onWordClick = vi.fn();
    const onExplainWord = vi.fn(async (): Promise<TranscriptWordMeaning> => ({ ok: true, senses: [], explanation: '説明' }));
    panel = createTranscriptPanel({ onSeek: () => {}, onWordClick, onExplainWord });
    panel.append({ id: 1, english: 'Break a leg!', videoTime: 1 });
    const words = wordsOf(rowsOf()[0]);
    words[0].dispatchEvent(new Event('mouseenter'));
    words[0].click();
    expect(popup()!.querySelector('.hp-word-head')!.textContent).toBe('Break');
    expect(onWordClick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    words[0].click(); // 表示中の単語をもう一度押しても取り直さない
    expect(onExplainWord).toHaveBeenCalledTimes(1);

    // 表示中に別の単語を押したら、すぐ切り替わる。
    words[0].dispatchEvent(new Event('mouseleave'));
    words[2].dispatchEvent(new Event('mouseenter'));
    words[2].click();
    expect(popup()!.querySelector('.hp-word-head')!.textContent).toBe('leg');
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplainWord).toHaveBeenCalledTimes(2);
  });

  it('単語をクリックすると onExplainWord と onExplain が両方呼ばれる', async () => {
    const wordCalls: Array<[string, string]> = [];
    const sentCalls: string[] = [];
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async (w, s) => {
        wordCalls.push([w, s]);
        return { ok: true, senses: [{ pos: 'V[I/T]', gloss: '壊す・破る' }], explanation: '単語の解説' };
      },
      onExplain: async (s) => {
        sentCalls.push(s);
        return { ok: true, translation: '頑張って！', explanation: '舞台前のイディオム。' };
      },
    });
    panel.append({ id: 1, english: 'Break a leg!', videoTime: 1 });
    const [breakSpan] = wordsOf(rowsOf()[0]);

    breakSpan.click();
    await vi.advanceTimersByTimeAsync(1000);

    expect(wordCalls).toEqual([['Break', 'Break a leg!']]);
    expect(sentCalls).toEqual(['Break a leg!']);
  });

  it('上段に単語＋品詞別訳、下段に和訳と解説が出る', async () => {
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({
        ok: true,
        senses: [{ pos: 'V[I/T]', gloss: '壊す・破る', definition: 'to separate into pieces' }],
        explanation: '単語ノート',
      }),
      onExplain: async () => ({ ok: true, translation: '頑張って！', explanation: '舞台前のイディオム。' }),
    });
    panel.append({ id: 1, english: 'Break a leg!', videoTime: 1 });
    wordsOf(rowsOf()[0])[0].click();
    await vi.advanceTimersByTimeAsync(1000);

    const p = popup();
    expect(p).not.toBeNull();
    const sections = p!.querySelectorAll('.hp-section');
    expect(sections).toHaveLength(2);
    // 上段＝単語セクション
    expect(sections[0].querySelector('.hp-word-head')?.textContent).toBe('Break');
    expect(sections[0].textContent).toContain('V[I/T]');
    expect(sections[0].textContent).toContain('壊す・破る');
    // 英語の定義は訳語の直後（下）に出る
    expect(sections[0].querySelector('.hp-gloss')?.nextElementSibling?.className).toBe('hp-def');
    expect(sections[0].querySelector('.hp-def')?.textContent).toBe('to separate into pieces');
    expect(sections[0].textContent).toContain('単語ノート');
    // 下段＝文セクション
    expect(sections[1].textContent).toContain('頑張って！');
    expect(sections[1].textContent).toContain('舞台前のイディオム。');
  });

  it('単語の応答だけ先に来てもポップアップは出る（文側はローディング表示が残る）', async () => {
    let resolveSent: (v: TranscriptMeaning) => void = () => {};
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({ ok: true, senses: [], explanation: '単語だけ' }),
      onExplain: () => new Promise<TranscriptMeaning>((r) => { resolveSent = r; }),
    });
    panel.append({ id: 1, english: 'Hello', videoTime: 1 });
    wordsOf(rowsOf()[0])[0].click();
    await vi.advanceTimersByTimeAsync(1000);

    const p = popup();
    expect(p!.textContent).toContain('単語だけ');
    expect(p!.querySelector('.loading')).not.toBeNull(); // 文側は thinking…

    resolveSent({ ok: true, translation: '後から来た和訳', explanation: '' });
    await vi.advanceTimersByTimeAsync(0);
    expect(popup()!.textContent).toContain('後から来た和訳');
  });

  it('応答が来るまでは、結果と同じ並び・文量のスケルトンで場所を取っておく', async () => {
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: () => new Promise<TranscriptWordMeaning>(() => {}),
      onExplain: () => new Promise<TranscriptMeaning>(() => {}),
    });
    panel.append({ id: 1, english: 'Hello', videoTime: 1 });
    wordsOf(rowsOf()[0])[0].click();
    await vi.advanceTimersByTimeAsync(1000);

    const sections = [...popup()!.querySelectorAll('.hp-section')];
    // 単語側：品詞 2 つぶん（訳 1 行＋英語の定義 1 行）と、説明 4 行。
    expect(sections[0].querySelectorAll('.hp-skel-gloss')).toHaveLength(2);
    expect(sections[0].querySelectorAll('.hp-skel-def')).toHaveLength(2);
    expect(sections[0].querySelectorAll('.hp-expl .hp-skel-line')).toHaveLength(4);
    // 文側：和訳ラベル → 訳 1 行 → 解説 4 行。
    expect(sections[1].querySelector('.hp-label')!.textContent).toBe('和訳');
    expect(sections[1].querySelectorAll('.hp-trans .hp-skel-line')).toHaveLength(1);
    expect(sections[1].querySelectorAll('.hp-expl .hp-skel-line')).toHaveLength(4);
  });

  it('単語に乗せただけでは、何秒置いてもポップアップは出ず、意味も取得しない', async () => {
    const onExplainWord = vi.fn(async (): Promise<TranscriptWordMeaning> => ({ ok: true, senses: [], explanation: '' }));
    const onExplain = vi.fn(async (): Promise<TranscriptMeaning> => ({ ok: true, translation: 'x', explanation: 'y' }));
    panel = createTranscriptPanel({ onSeek: () => {}, onExplainWord, onExplain });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const word = wordsOf(rowsOf()[0])[0];

    word.dispatchEvent(new Event('mouseenter'));
    word.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(5000);

    expect(onExplainWord).not.toHaveBeenCalled();
    expect(onExplain).not.toHaveBeenCalled();
    expect(popup()).toBeNull();
  });

  it('一時停止の設定がオフ（onWordClick 未指定）でも、単語クリックはシークせずポップアップを出す', () => {
    const onSeek = vi.fn();
    panel = createTranscriptPanel({
      onSeek, onExplainWord: async () => ({ ok: true, senses: [], explanation: '' }),
    });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    wordsOf(rowsOf()[0])[0].click();
    expect(popup()).not.toBeNull();
    expect(onSeek).not.toHaveBeenCalled();
  });

  it('エラー応答は赤字(.err)で表示する（単語側）', async () => {
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({ ok: false, error: 'APIキーが未設定です。' }),
      onExplain: async () => ({ ok: true, translation: 'x', explanation: '' }),
    });
    panel.append({ id: 1, english: 'X', videoTime: 1 });
    wordsOf(rowsOf()[0])[0].click();
    await vi.advanceTimersByTimeAsync(1000);

    const p = popup();
    expect(p!.textContent).toContain('APIキーが未設定です。');
    expect(p!.querySelector('.err')).not.toBeNull();
  });

  it('別の単語へ移ると古い応答は無視され、最後にクリックした単語の意味だけが残る', async () => {
    let resolveFirstWord: (v: TranscriptWordMeaning) => void = () => {};
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: (w) => {
        if (w === 'first') return new Promise<TranscriptWordMeaning>((r) => { resolveFirstWord = r; });
        return Promise.resolve({ ok: true, senses: [{ pos: 'N[C]', gloss: 'SECOND-訳' }], explanation: 'SECOND-解説' });
      },
      onExplain: async () => ({ ok: true, translation: 'sent', explanation: '' }),
    });
    panel.append({ id: 1, english: 'first second', videoTime: 1 });
    const [firstSpan, secondSpan] = wordsOf(rowsOf()[0]);

    firstSpan.click();
    await vi.advanceTimersByTimeAsync(1000); // first 要求中（未解決）
    secondSpan.click(); // 表示中の切替
    await vi.advanceTimersByTimeAsync(1000); // second 解決→描画

    resolveFirstWord({ ok: true, senses: [{ pos: 'V[I]', gloss: 'FIRST-訳' }], explanation: 'FIRST-解説' });
    await vi.advanceTimersByTimeAsync(0);

    const p = popup();
    expect(p!.textContent).toContain('SECOND-訳');
    expect(p!.textContent).not.toContain('FIRST-訳');
  });

  it('ポップアップ表示中に別の単語へ乗せても切り替わらず、クリックで切り替わる', async () => {
    const seen: string[] = [];
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async (w) => {
        seen.push(w);
        return { ok: true, senses: [], explanation: `expl:${w}` };
      },
      onExplain: async () => ({ ok: true, translation: 't', explanation: '' }),
    });
    panel.append({ id: 1, english: 'one two three', videoTime: 1 });
    const [one, two, three] = wordsOf(rowsOf()[0]);

    one.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(popup()).not.toBeNull();
    expect(seen).toEqual(['one']);

    two.dispatchEvent(new Event('mouseenter'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(seen).toEqual(['one']);
    expect(popup()!.textContent).toContain('expl:one');

    three.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual(['one', 'three']);
    expect(popup()!.textContent).toContain('three');
  });

  it('ポップアップへ向かう途中で単語を通過しただけでは切り替わらない（回帰）', async () => {
    const seen: string[] = [];
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async (w) => {
        seen.push(w);
        return { ok: true, senses: [], explanation: `expl:${w}` };
      },
      onExplain: async () => ({ ok: true, translation: 't', explanation: '' }),
    });
    panel.append({ id: 1, english: 'one two', videoTime: 1 });
    panel.append({ id: 2, english: 'three four', videoTime: 2 });
    const [rowA, rowB] = rowsOf();
    const [one, two] = wordsOf(rowA);
    const [three] = wordsOf(rowB);

    one.click();
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen).toEqual(['one']);

    // カーソルが one → two → (行を出て) three → ポップアップ へ素早く移動する。
    one.dispatchEvent(new Event('mouseleave'));
    two.dispatchEvent(new Event('mouseenter'));
    await vi.advanceTimersByTimeAsync(60);
    two.dispatchEvent(new Event('mouseleave'));
    rowA.dispatchEvent(new Event('mouseleave'));
    three.dispatchEvent(new Event('mouseenter'));
    await vi.advanceTimersByTimeAsync(60);
    three.dispatchEvent(new Event('mouseleave'));
    rowB.dispatchEvent(new Event('mouseleave'));
    popup()!.dispatchEvent(new Event('mouseenter'));
    await vi.advanceTimersByTimeAsync(1000);

    expect(seen).toEqual(['one']);
    expect(popup()).not.toBeNull();
    expect(popup()!.textContent).toContain('expl:one');
  });

  it('onExplainWord のみ指定なら下段（文セクション）は出ない', async () => {
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({ ok: true, senses: [{ pos: 'N[C]', gloss: 'x' }], explanation: '' }),
    });
    panel.append({ id: 1, english: 'Solo', videoTime: 1 });
    wordsOf(rowsOf()[0])[0].click();
    await vi.advanceTimersByTimeAsync(1000);

    expect(popup()!.querySelectorAll('.hp-section')).toHaveLength(1);
  });

  it('onExplain のみ指定なら上段（単語セクション）は出ない（後方互換）', async () => {
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplain: async () => ({ ok: true, translation: '和訳のみ', explanation: '' }),
    });
    panel.append({ id: 1, english: 'Solo', videoTime: 1 });
    wordsOf(rowsOf()[0])[0].click();
    await vi.advanceTimersByTimeAsync(1000);

    const p = popup();
    expect(p!.querySelectorAll('.hp-section')).toHaveLength(1);
    expect(p!.textContent).toContain('和訳のみ');
    expect(p!.querySelector('.hp-word-head')).toBeNull();
  });

  it('どちらのコールバックも未指定ならクリックしてもポップアップは出ない', async () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    panel.append({ id: 1, english: 'Nothing', videoTime: 1 });
    wordsOf(rowsOf()[0])[0].click();
    await vi.advanceTimersByTimeAsync(1000);
    expect(popup()).toBeNull();
    expect(wordsOf(rowsOf()[0])[0].classList.contains('popup-target')).toBe(false);
  });

  describe('ポップアップが説明している単語のハイライト', () => {
    function highlighted(): HTMLSpanElement[] {
      const host = document.getElementById(HOST_ID);
      return Array.from(host!.shadowRoot!.querySelectorAll<HTMLSpanElement>('.word.popup-target'));
    }
    function makePanel(): TranscriptPanel {
      return createTranscriptPanel({
        onSeek: () => {},
        onExplainWord: async (w) => ({ ok: true, senses: [], explanation: `expl:${w}` }),
        onExplain: async () => ({ ok: true, translation: 't', explanation: '' }),
      });
    }

    it('ポップアップが開くとその単語だけがハイライトされる（乗せただけでは付かない）', async () => {
      panel = makePanel();
      panel.append({ id: 1, english: 'one two', videoTime: 1 });
      const [one] = wordsOf(rowsOf()[0]);

      one.dispatchEvent(new Event('mouseenter'));
      await vi.advanceTimersByTimeAsync(1000);
      expect(highlighted()).toEqual([]);
      one.click();
      await vi.advanceTimersByTimeAsync(1000);

      expect(highlighted()).toEqual([one]);
    });

    it('別の単語へ切り替わるとハイライトも移り、常に1語だけになる（行を跨いでも）', async () => {
      panel = makePanel();
      panel.append({ id: 1, english: 'one two', videoTime: 1 });
      panel.append({ id: 2, english: 'three', videoTime: 2 });
      const [one, two] = wordsOf(rowsOf()[0]);
      const [three] = wordsOf(rowsOf()[1]);

      one.click();
      await vi.advanceTimersByTimeAsync(1000);
      two.click();
      await vi.advanceTimersByTimeAsync(1000);
      expect(highlighted()).toEqual([two]);

      three.click();
      await vi.advanceTimersByTimeAsync(1000);
      expect(highlighted()).toEqual([three]);
    });

    it('同じ綴りの単語が並んでいても、クリックした位置の単語だけをハイライトする', async () => {
      panel = makePanel();
      panel.append({ id: 1, english: 'the cat and the dog', videoTime: 1 });
      const words = wordsOf(rowsOf()[0]);
      const secondThe = words[3];

      secondThe.click();
      await vi.advanceTimersByTimeAsync(1000);

      expect(highlighted()).toEqual([secondThe]);
    });

    it('ポップアップへカーソルを移している間はハイライトが残る', async () => {
      panel = makePanel();
      panel.append({ id: 1, english: 'one two', videoTime: 1 });
      const row = rowsOf()[0];
      const [one] = wordsOf(row);

      one.click();
      await vi.advanceTimersByTimeAsync(1000);
      one.dispatchEvent(new Event('mouseleave'));
      row.dispatchEvent(new Event('mouseleave'));
      popup()!.dispatchEvent(new Event('mouseenter'));
      await vi.advanceTimersByTimeAsync(1000);

      expect(highlighted()).toEqual([one]);
    });

    it('ポップアップが閉じるとハイライトも消える（再生されたとき・Esc）', async () => {
      panel = makePanel();
      panel.append({ id: 1, english: 'one two', videoTime: 1 });
      const row = rowsOf()[0];
      const [one, two] = wordsOf(row);

      one.click();
      await vi.advanceTimersByTimeAsync(1000);
      row.dispatchEvent(new Event('mouseleave'));
      await vi.advanceTimersByTimeAsync(300);
      expect(highlighted()).toEqual([one]);
      panel.closeWordPopup();
      expect(popup()).toBeNull();
      expect(highlighted()).toEqual([]);

      two.click();
      await vi.advanceTimersByTimeAsync(1000);
      expect(highlighted()).toEqual([two]);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(popup()).toBeNull();
      expect(highlighted()).toEqual([]);
    });
  });
});

describe('createTranscriptPanel — clear() で履歴を全消去', () => {
  let panel: TranscriptPanel | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });

  afterEach(() => {
    vi.useRealTimers();
    panel?.destroy();
    panel = null;
  });

  function rowsOf(): HTMLDivElement[] {
    const host = document.getElementById(HOST_ID);
    return Array.from(host!.shadowRoot!.querySelectorAll<HTMLDivElement>('.row'));
  }
  function popup(): HTMLDivElement | null {
    const host = document.getElementById(HOST_ID);
    return host!.shadowRoot!.querySelector<HTMLDivElement>('.hover-popup');
  }

  it('clear() で全ての行が消える', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    panel.append({ id: 1, english: 'A', videoTime: 1 });
    panel.append({ id: 2, english: 'B', videoTime: 2 });
    expect(rowsOf()).toHaveLength(2);

    panel.clear();
    expect(rowsOf()).toHaveLength(0);
  });

  it('clear() 後の updateActiveByTime は何もせず例外を出さない', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    panel.append({ id: 1, english: 'A', videoTime: 10 });
    panel.clear();
    expect(() => panel!.updateActiveByTime(50)).not.toThrow();
    expect(rowsOf().filter((r) => r.classList.contains('active'))).toHaveLength(0);
  });

  it('clear() 後に append すると新しい行が先頭になる', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    panel.append({ id: 1, english: 'OLD', videoTime: 1000 });
    panel.clear();
    panel.append({ id: 2, english: 'NEW', videoTime: 3 });

    const rows = rowsOf();
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('NEW');
    expect(rows[0].textContent).not.toContain('OLD');
  });

  it('clear() 後に旧 id へ setTranslation しても無視され例外を出さない（遅延翻訳の混入防止）', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    panel.append({ id: 1, english: 'OLD', videoTime: 1 });
    panel.clear();
    expect(() => panel!.setTranslation(1, '遅れて来た翻訳')).not.toThrow();
    const host = document.getElementById(HOST_ID);
    expect(host!.shadowRoot!.textContent).not.toContain('遅れて来た翻訳');
  });

  it('ホバーカードが開いている状態で clear() すると閉じる', async () => {
    vi.useFakeTimers();
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplain: async () => ({ ok: true, translation: 'x', explanation: 'y' }),
    });
    panel.append({ id: 1, english: 'Hello', videoTime: 1 });
    wordsOf(rowsOf()[0])[0].click();
    await vi.advanceTimersByTimeAsync(1000);
    expect(popup()).not.toBeNull();

    panel.clear();
    expect(popup()).toBeNull();
  });
});

describe('createTranscriptPanel — 履歴の手動消去ボタン', () => {
  let panel: TranscriptPanel | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });

  afterEach(() => {
    panel?.destroy();
    panel = null;
  });

  function clearButton(): HTMLElement | null {
    const host = document.getElementById(HOST_ID);
    return host!.shadowRoot!.querySelector<HTMLElement>('.clear');
  }

  it('onClearHistory 指定時、ヘッダーに消去ボタンが表示される', () => {
    panel = createTranscriptPanel({ onSeek: () => {}, onClearHistory: () => {} });
    expect(clearButton()).not.toBeNull();
  });

  it('消去ボタンをクリックすると onClearHistory が1回呼ばれる', () => {
    let calls = 0;
    panel = createTranscriptPanel({ onSeek: () => {}, onClearHistory: () => { calls++; } });
    clearButton()!.click();
    expect(calls).toBe(1);
  });

  it('onClearHistory 未指定なら消去ボタンは表示されない', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    expect(clearButton()).toBeNull();
  });
});

describe('clampReopenPosition — 再表示ボタンを画面内に収める', () => {
  const box = { width: 28, height: 28, viewportWidth: 800, viewportHeight: 600 };

  it('画面内の位置はそのまま（整数に丸める）', () => {
    expect(clampReopenPosition({ left: 100.4, top: 200.6 }, box)).toEqual({ left: 100, top: 201 });
  });

  it('左上へはみ出すと余白 4px の位置に収める', () => {
    expect(clampReopenPosition({ left: -50, top: -10 }, box)).toEqual({ left: 4, top: 4 });
  });

  it('右下へはみ出すとボタン全体が見える位置に収める', () => {
    expect(clampReopenPosition({ left: 9999, top: 9999 }, box)).toEqual({ left: 768, top: 568 });
  });
});

describe('createTranscriptPanel — 再表示ボタン（小型・ドラッグ移動）', () => {
  let panel: TranscriptPanel | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });

  afterEach(() => {
    panel?.destroy();
    panel = null;
  });

  function shadow(): ShadowRoot {
    return document.getElementById(HOST_ID)!.shadowRoot!;
  }
  function closePanel(): HTMLButtonElement {
    shadow().querySelector<HTMLButtonElement>('.x')!.click();
    return shadow().querySelector<HTMLButtonElement>('.reopen')!;
  }
  function pointer(el: HTMLElement, type: string, x: number, y: number): void {
    const ev = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperty(ev, 'pointerId', { value: 1 });
    el.dispatchEvent(ev);
  }
  const panelVisible = (): boolean => shadow().querySelector<HTMLElement>('.host')!.style.display !== 'none';

  it('作成直後はパネルを開かず、再表示ボタンだけを出す', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    expect(panelVisible()).toBe(false);
    const reopen = shadow().querySelector<HTMLButtonElement>('.reopen')!;
    expect(reopen.style.display).toBe('');
    reopen.click();
    expect(panelVisible()).toBe(true);
  });

  it('Delete と Close ボタンにはアイコン（SVG）と文字が並ぶ', () => {
    panel = createTranscriptPanel({ onSeek: () => {}, onClearHistory: () => {} });
    for (const [sel, label] of [['.clear', 'Delete'], ['.x', 'Close']] as const) {
      const btn = shadow().querySelector<HTMLButtonElement>(sel)!;
      expect(btn.querySelector('svg')).not.toBeNull();
      expect(btn.textContent).toBe(label);
    }
  });

  it('閉じると文字なしのアイコンボタンだけが出る（占有面積を小さくする）', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    const reopen = closePanel();
    expect(reopen.style.display).toBe('');
    expect(reopen.textContent).toBe('☰');
    expect(reopen.getAttribute('aria-label')).toBe('Open transcript');
  });

  it('動かさずにクリックするとパネルが開く', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    const reopen = closePanel();
    pointer(reopen, 'pointerdown', 10, 10);
    pointer(reopen, 'pointerup', 11, 10);
    reopen.click();
    expect(panelVisible()).toBe(true);
  });

  it('ドラッグすると位置が変わり、離した直後のクリックではパネルを開かない', async () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    const reopen = closePanel();
    pointer(reopen, 'pointerdown', 10, 10);
    pointer(reopen, 'pointermove', 110, 210);
    pointer(reopen, 'pointerup', 110, 210);
    reopen.click();
    expect(panelVisible()).toBe(false);
    // 掴んだ点（ボタン左上から 10px）を保ったまま動く
    expect(reopen.style.left).toBe('100px');
    expect(reopen.style.top).toBe('200px');
    expect(reopen.style.right).toBe('auto');
    await Promise.resolve();
    const stored = await chrome.storage.local.get('transcriptReopenPosition');
    expect(stored.transcriptReopenPosition).toEqual({ left: 100, top: 200 });
    // 次のクリックは普通に開く
    reopen.click();
    expect(panelVisible()).toBe(true);
  });

  it('保存済みの位置があれば、その位置にボタンを置く', async () => {
    await chrome.storage.local.set({ transcriptReopenPosition: { left: 50, top: 60 } });
    panel = createTranscriptPanel({ onSeek: () => {} });
    await new Promise((r) => setTimeout(r, 0));
    const reopen = closePanel();
    expect(reopen.style.left).toBe('50px');
    expect(reopen.style.top).toBe('60px');
  });
});

describe('createTranscriptPanel — YouTube のヘッダーを塞がない', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.getElementById(HOST_ID)?.remove();
    document.body.replaceChildren();
  });

  const mountWithMasthead = (url: string): HTMLElement => {
    vi.stubGlobal('location', new URL(url));
    const masthead = document.createElement('div');
    masthead.id = 'masthead-container';
    masthead.getBoundingClientRect = () => ({ bottom: 56 } as DOMRect);
    document.body.replaceChildren(masthead);
    createTranscriptPanel({ onSeek: () => {} });
    return document.getElementById(HOST_ID)!;
  };

  it('YouTube ではヘッダーの高さぶん下げて、パネルと☰ボタンをヘッダーの下に置く', () => {
    const host = mountWithMasthead('https://www.youtube.com/watch?v=abc');
    expect(host.style.getPropertyValue('--us-top-offset')).toBe('56px');
    const css = host.shadowRoot!.querySelector('style')!.textContent!;
    expect(css).toContain('top: calc(var(--us-top-offset, 0px) + 12px)');
    expect(css).toContain('height: calc(100% - var(--us-top-offset, 0px) - 24px)');
  });

  it('YouTube は下を空けず、Prime 用の見た目も付けない', () => {
    const host = mountWithMasthead('https://www.youtube.com/watch?v=abc');
    expect(host.style.getPropertyValue('--us-bottom-offset')).toBe('0px');
    expect(host.dataset.site).toBeUndefined();
  });

  it('Prime Video は右上のアイコンとシークバーを避けて上下を空け、浮きカードの見た目にする', () => {
    const host = mountWithMasthead('https://www.primevideo.com/detail/B0X');
    expect(host.style.getPropertyValue('--us-top-offset')).toBe('96px');
    expect(host.style.getPropertyValue('--us-bottom-offset')).toBe('140px');
    expect(host.dataset.site).toBe('prime');
    const css = host.shadowRoot!.querySelector('style')!.textContent!;
    expect(css).toContain(':host([data-site="prime"]) .panel');
  });

  it('Prime Video は全画面でも右上にアイコンが出るので下げたままにする', () => {
    const host = mountWithMasthead('https://www.amazon.co.jp/gp/video/detail/B0X');
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: document.body });
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(host.style.getPropertyValue('--us-top-offset')).toBe('96px');
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });
});

describe('createTranscriptPanel — 行の単語以外ホバーで和訳＋解説を行の下に表示', () => {
  let panel: TranscriptPanel | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    panel?.destroy();
    panel = null;
  });

  function shadow(): ShadowRoot {
    return document.getElementById(HOST_ID)!.shadowRoot!;
  }
  function rowsOf(): HTMLDivElement[] {
    return Array.from(shadow().querySelectorAll<HTMLDivElement>('.row'));
  }
  /** 実ブラウザ同様、バブリングする mousemove を発火する（対象要素＝カーソル直下の要素）。 */
  function move(el: Element): void {
    el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  }
  function enOf(row: HTMLDivElement): HTMLDivElement {
    return row.querySelector<HTMLDivElement>('.en')!;
  }
  function meaningOf(row: HTMLDivElement): HTMLDivElement | null {
    return row.querySelector<HTMLDivElement>('.row-meaning');
  }

  it('単語以外に 1000ms 置くと onExplain が英文で呼ばれ、和訳と解説が行の末尾に出る', async () => {
    const calls: string[] = [];
    const onSeek = vi.fn();
    panel = createTranscriptPanel({
      onSeek,
      onExplain: async (s) => {
        calls.push(s);
        return { ok: true, translation: '頑張って！', explanation: '舞台前のイディオム。' };
      },
    });
    panel.append({ id: 1, english: 'Break a leg!', videoTime: 7 });
    const row = rowsOf()[0];

    move(enOf(row)); // 語間（テキストノード上）は対象が .en になる
    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toEqual([]);
    expect(meaningOf(row)).toBeNull();
    await vi.advanceTimersByTimeAsync(1);

    expect(calls).toEqual(['Break a leg!']);
    const m = meaningOf(row)!;
    expect(m.querySelector('.rm-trans')!.textContent).toBe('頑張って！');
    expect(m.querySelector('.rm-expl')!.textContent).toBe('舞台前のイディオム。');
    expect(row.lastElementChild).toBe(m);
    expect(shadow().querySelector('.hover-popup')).toBeNull(); // 単語ポップアップは出ない

    m.click(); // 差し込み表示のクリックも行のシーク
    expect(onSeek).toHaveBeenCalledWith(7);
  });

  it('応答が来るまでは Thinking… を出す', async () => {
    let resolve: (v: TranscriptMeaning) => void = () => {};
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplain: () => new Promise<TranscriptMeaning>((r) => { resolve = r; }),
    });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const row = rowsOf()[0];
    move(row);
    await vi.advanceTimersByTimeAsync(1000);

    expect(meaningOf(row)!.querySelector('.rm-body.loading')!.textContent).toBe('Thinking…');
    resolve({ ok: true, translation: 'やあ', explanation: '' });
    await vi.advanceTimersByTimeAsync(0);
    expect(meaningOf(row)!.querySelector('.loading')).toBeNull();
    expect(meaningOf(row)!.querySelector('.rm-trans')!.textContent).toBe('やあ');
    expect(meaningOf(row)!.querySelector('.rm-expl')).toBeNull(); // 空の解説は出さない
  });

  it('単語の上に置いているだけでは行の表示は出ない', async () => {
    const onExplain = vi.fn().mockResolvedValue({ ok: true, translation: 'x', explanation: 'y' });
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const row = rowsOf()[0];

    move(wordsOf(row)[0]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).not.toHaveBeenCalled();
    expect(meaningOf(row)).toBeNull();
  });

  it('マウスを動かさずに出る mouseover（自動スクロールで行が流れてきた時）では発火しない', async () => {
    const onExplain = vi.fn().mockResolvedValue({ ok: true, translation: 'x', explanation: 'y' });
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const row = rowsOf()[0];

    enOf(row).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).not.toHaveBeenCalled();
    expect(meaningOf(row)).toBeNull();
  });

  it('1000ms 前に単語へ移る／行を離れるとドウェルは取り消される', async () => {
    const onExplain = vi.fn().mockResolvedValue({ ok: true, translation: 'x', explanation: 'y' });
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const row = rowsOf()[0];

    move(enOf(row));
    await vi.advanceTimersByTimeAsync(300);
    move(wordsOf(row)[0]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).not.toHaveBeenCalled();

    move(enOf(row));
    await vi.advanceTimersByTimeAsync(300);
    row.dispatchEvent(new Event('mouseleave'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).not.toHaveBeenCalled();
  });

  it('同じ行の単語以外を移動してもドウェルは張り直さない（最初の位置から 1000ms で出る）', async () => {
    const onExplain = vi.fn().mockResolvedValue({ ok: true, translation: 'x', explanation: 'y' });
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const row = rowsOf()[0];

    move(row);
    await vi.advanceTimersByTimeAsync(300);
    move(enOf(row));
    await vi.advanceTimersByTimeAsync(700);
    expect(onExplain).toHaveBeenCalledTimes(1);
  });

  it('行から離れても表示は残り、成功済みの行へ再ホバーしても再要求しない', async () => {
    const onExplain = vi.fn().mockResolvedValue({ ok: true, translation: '残る和訳', explanation: '' });
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const row = rowsOf()[0];

    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    row.dispatchEvent(new Event('mouseleave'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(meaningOf(row)!.querySelector('.rm-trans')!.textContent).toBe('残る和訳');

    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).toHaveBeenCalledTimes(1);
  });

  it('エラーは赤字で出て、再ホバーで再要求する', async () => {
    const onExplain = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: '取得できませんでした' })
      .mockResolvedValueOnce({ ok: true, translation: '再取得した和訳', explanation: '' });
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const row = rowsOf()[0];

    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    expect(meaningOf(row)!.querySelector('.rm-body.err')!.textContent).toBe('取得できませんでした');

    row.dispatchEvent(new Event('mouseleave'));
    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).toHaveBeenCalledTimes(2);
    expect(row.querySelectorAll('.row-meaning')).toHaveLength(1);
    expect(meaningOf(row)!.querySelector('.err')).toBeNull();
    expect(meaningOf(row)!.querySelector('.rm-trans')!.textContent).toBe('再取得した和訳');
  });

  it('エラー表示中に同じ行の中でマウスを動かしても再要求せず、行を出て戻ってから再要求する', async () => {
    const onExplain = vi.fn().mockResolvedValue({ ok: false, error: '取得できませんでした' });
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const row = rowsOf()[0];

    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).toHaveBeenCalledTimes(1);
    expect(meaningOf(row)!.querySelector('.rm-body.err')).not.toBeNull();

    // エラーを読んでいる間の小さな動きでは再要求しない
    for (let i = 0; i < 4; i++) {
      move(enOf(row));
      await vi.advanceTimersByTimeAsync(300);
    }
    move(row);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).toHaveBeenCalledTimes(1);

    row.dispatchEvent(new Event('mouseleave'));
    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).toHaveBeenCalledTimes(2);
  });

  it('単語ポップアップと行の表示が同じ文を同時に要求しても onExplain は1回だけ呼ばれ、両方に結果が出る', async () => {
    let resolve: (v: TranscriptMeaning) => void = () => {};
    const onExplain = vi.fn(() => new Promise<TranscriptMeaning>((r) => { resolve = r; }));
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Break a leg!', videoTime: 1 });
    const row = rowsOf()[0];

    wordsOf(row)[0].click();
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).toHaveBeenCalledTimes(1);
    expect(shadow().querySelector('.hover-popup')).not.toBeNull();

    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).toHaveBeenCalledTimes(1);
    expect(meaningOf(row)!.querySelector('.rm-body.loading')).not.toBeNull();

    resolve({ ok: true, translation: '頑張って！', explanation: '舞台前のイディオム。' });
    await vi.advanceTimersByTimeAsync(0);
    expect(shadow().querySelector('.hover-popup')!.textContent).toContain('頑張って！');
    expect(meaningOf(row)!.querySelector('.rm-trans')!.textContent).toBe('頑張って！');

    // 決着後は共有が外れ、別の要求は改めて onExplain に届く
    panel.append({ id: 2, english: 'Break a leg!', videoTime: 2 });
    move(enOf(rowsOf()[1]));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).toHaveBeenCalledTimes(2);
  });

  /** 応答を返さない onExplain。中断の合図（signal）を調べるために使う。 */
  function pendingExplain() {
    return vi.fn((_s: string, _n: unknown, _signal: AbortSignal) => new Promise<TranscriptMeaning>(() => {}));
  }

  it('取得中に行を離れたら読み込みを止めて表示を消し、もう一度置くと取り直す', async () => {
    const onExplain = pendingExplain();
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const row = rowsOf()[0];
    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    const signal = onExplain.mock.calls[0]![2];

    row.dispatchEvent(new Event('mouseleave'));
    await vi.advanceTimersByTimeAsync(199);
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal.aborted).toBe(true);
    expect(meaningOf(row)).toBeNull();

    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).toHaveBeenCalledTimes(2);
    expect(onExplain.mock.calls[1]![2].aborted).toBe(false);
  });

  it('取得中に一瞬だけ行を外れて戻ったときは読み込みを続ける', async () => {
    const onExplain = pendingExplain();
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const row = rowsOf()[0];
    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    row.dispatchEvent(new Event('mouseleave'));
    await vi.advanceTimersByTimeAsync(100);
    row.dispatchEvent(new Event('mouseenter'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain.mock.calls[0]![2].aborted).toBe(false);
    expect(meaningOf(row)!.querySelector('.loading')).not.toBeNull();
  });

  it('クリックで開いた単語ポップアップが同じ文を待っていれば、行を離れても読み込みを止めない', async () => {
    let resolve: (v: TranscriptMeaning) => void = () => {};
    const onExplain = vi.fn((_s: string, _n: unknown, _signal: AbortSignal) => new Promise<TranscriptMeaning>((r) => { resolve = r; }));
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Break a leg!', videoTime: 1 });
    const row = rowsOf()[0];
    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    wordsOf(row)[0].click();
    expect(onExplain).toHaveBeenCalledTimes(1);
    row.dispatchEvent(new Event('mouseleave'));
    const popup = shadow().querySelector('.hover-popup')!;
    popup.dispatchEvent(new Event('mouseenter'));
    await vi.advanceTimersByTimeAsync(300);
    expect(meaningOf(row)).toBeNull();
    expect(onExplain.mock.calls[0]![2].aborted).toBe(false);
    resolve({ ok: true, translation: '頑張って！', explanation: '' });
    await vi.advanceTimersByTimeAsync(0);
    expect(popup.textContent).toContain('頑張って！');
  });

  it('取得済み・取得中の行ではマウスを動かしてもドウェルを始めない', async () => {
    let resolve: (v: TranscriptMeaning) => void = () => {};
    const onExplain = vi.fn(() => new Promise<TranscriptMeaning>((r) => { resolve = r; }));
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const row = rowsOf()[0];
    const spy = vi.spyOn(globalThis, 'setTimeout');

    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).toHaveBeenCalledTimes(1);

    spy.mockClear();
    move(enOf(row)); // 取得中
    expect(spy).not.toHaveBeenCalled();

    resolve({ ok: true, translation: 'やあ', explanation: '' });
    await vi.advanceTimersByTimeAsync(0);
    spy.mockClear();
    move(enOf(row)); // 取得済み
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(onExplain).toHaveBeenCalledTimes(1);
  });

  it('onExplain が reject してもエラー表示になり、例外を外へ出さない', async () => {
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain: () => Promise.reject(new Error('boom')) });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const row = rowsOf()[0];
    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    expect(meaningOf(row)!.querySelector('.rm-body.err')!.textContent).toBe('和訳を取得できませんでした。');
  });

  it('デュアル字幕の和訳（.ja）がある行では解説だけを出す', async () => {
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplain: async () => ({ ok: true, translation: '重複する和訳', explanation: '補足の解説' }),
    });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    panel.setTranslation(1, 'やあ、そこの人');
    const row = rowsOf()[0];
    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);

    expect(meaningOf(row)!.querySelector('.rm-trans')).toBeNull();
    expect(meaningOf(row)!.querySelector('.rm-expl')!.textContent).toBe('補足の解説');
  });

  it('描くものが無い応答では空の枠を残さず、再ホバーしても再要求しない', async () => {
    const onExplain = vi.fn().mockResolvedValue({ ok: true, translation: 'x', explanation: '' });
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    panel.setTranslation(1, '既存');
    const row = rowsOf()[0];
    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    expect(meaningOf(row)).toBeNull();

    row.dispatchEvent(new Event('mouseleave'));
    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).toHaveBeenCalledTimes(1);
    expect(meaningOf(row)).toBeNull();
  });

  it('英文が更新されると表示が消え、遅れて届いた古い応答は捨てられる', async () => {
    const resolvers: Array<(v: TranscriptMeaning) => void> = [];
    const calls: string[] = [];
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplain: (s) => {
        calls.push(s);
        return new Promise<TranscriptMeaning>((r) => { resolvers.push(r); });
      },
    });
    panel.append({ id: 1, english: 'Good', videoTime: 1 });
    const row = rowsOf()[0];
    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    expect(meaningOf(row)).not.toBeNull();

    panel.append({ id: 1, english: 'Good morning', videoTime: 1 });
    expect(meaningOf(row)).toBeNull();
    resolvers[0]({ ok: true, translation: '古い和訳', explanation: '' });
    await vi.advanceTimersByTimeAsync(0);
    expect(meaningOf(row)).toBeNull();

    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toEqual(['Good', 'Good morning']);
    resolvers[1]({ ok: true, translation: 'おはよう', explanation: '' });
    await vi.advanceTimersByTimeAsync(0);
    expect(meaningOf(row)!.querySelector('.rm-trans')!.textContent).toBe('おはよう');
  });

  it('ドウェル中に英文が更新されるとそのドウェルは取り消される', async () => {
    const onExplain = vi.fn().mockResolvedValue({ ok: true, translation: 'x', explanation: '' });
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Good', videoTime: 1 });
    move(enOf(rowsOf()[0]));
    await vi.advanceTimersByTimeAsync(300);
    panel.append({ id: 1, english: 'Good morning', videoTime: 1 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).not.toHaveBeenCalled();
  });

  it('clear() 後に遅れて届いた応答は何も描かず、例外も出さない', async () => {
    let resolve: (v: TranscriptMeaning) => void = () => {};
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplain: () => new Promise<TranscriptMeaning>((r) => { resolve = r; }),
    });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const oldRow = rowsOf()[0];
    move(enOf(oldRow));
    await vi.advanceTimersByTimeAsync(1000);

    panel.clear();
    expect(rowsOf()).toHaveLength(0);
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 }); // 同じ id で作り直す
    resolve({ ok: true, translation: '遅い和訳', explanation: '' });
    await vi.advanceTimersByTimeAsync(0);
    expect(rowsOf()).toHaveLength(1);
    expect(meaningOf(rowsOf()[0])).toBeNull();
    expect(meaningOf(oldRow)).toBeNull(); // 消えた行にも描き込まない（応答は無効化済み）
  });

  it('clear() はドウェル中のタイマーも取り消す', async () => {
    const onExplain = vi.fn().mockResolvedValue({ ok: true, translation: 'x', explanation: '' });
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    move(enOf(rowsOf()[0]));
    await vi.advanceTimersByTimeAsync(300);
    panel.clear();
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 }); // 同じ id で作り直す
    await vi.advanceTimersByTimeAsync(1000);
    expect(onExplain).not.toHaveBeenCalled();
    expect(meaningOf(rowsOf()[0])).toBeNull();
  });

  it('onExplain 未指定なら何も出ず、行クリックでシークできる', async () => {
    const onSeek = vi.fn();
    panel = createTranscriptPanel({ onSeek });
    panel.append({ id: 1, english: 'Hello there', videoTime: 3 });
    const row = rowsOf()[0];
    move(enOf(row));
    await vi.advanceTimersByTimeAsync(1000);
    expect(meaningOf(row)).toBeNull();
    row.click();
    expect(onSeek).toHaveBeenCalledWith(3);
  });
});

describe('createTranscriptPanel — 履歴パネルのホバーで一時停止の通知', () => {
  let panel: TranscriptPanel | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    panel?.destroy();
    panel = null;
  });

  function shadow(): ShadowRoot {
    return document.getElementById(HOST_ID)!.shadowRoot!;
  }
  function panelEl(): HTMLDivElement {
    // ホバーの判定は、カードと直下のジャンプボタンを含む外枠が受ける。
    return shadow().querySelector<HTMLDivElement>('.host')!;
  }
  function popup(): HTMLDivElement | null {
    return shadow().querySelector<HTMLDivElement>('.hover-popup');
  }
  /** 単語ポップアップを開いた状態にする。 */
  async function openWordPopup(): Promise<void> {
    const row = shadow().querySelector<HTMLDivElement>('.row')!;
    wordsOf(row)[0].click();
    await vi.advanceTimersByTimeAsync(1000);
    expect(popup()).not.toBeNull();
  }

  it('パネルに入ると onHoverStart、出ると onHoverEnd({resume:true}) を通知する', () => {
    const onHoverStart = vi.fn();
    const onHoverEnd = vi.fn();
    panel = createTranscriptPanel({ onSeek: () => {}, onHoverStart, onHoverEnd });

    panelEl().dispatchEvent(new Event('mouseenter'));
    expect(onHoverStart).toHaveBeenCalledTimes(1);
    expect(onHoverEnd).not.toHaveBeenCalled();

    panelEl().dispatchEvent(new Event('mouseleave'));
    expect(onHoverEnd).toHaveBeenCalledTimes(1);
    expect(onHoverEnd).toHaveBeenCalledWith({ resume: true });
  });

  it('単語の上に乗せている間も、ポップアップは出さずに一時停止の通知を保つ', async () => {
    const onHoverStart = vi.fn();
    const onHoverEnd = vi.fn();
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({ ok: true, senses: [], explanation: '' }),
      onHoverStart,
      onHoverEnd,
    });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const word = wordsOf(shadow().querySelector<HTMLDivElement>('.row')!)[0];
    panelEl().dispatchEvent(new Event('mouseenter'));
    word.dispatchEvent(new Event('mouseenter'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(popup()).toBeNull();
    expect(onHoverStart).toHaveBeenCalledTimes(1);
    expect(onHoverEnd).not.toHaveBeenCalled();
  });

  it('単語をクリックしたら、パネルやポップアップから外れても閉じず、再開も通知しない', async () => {
    const onHoverEnd = vi.fn();
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({ ok: true, senses: [], explanation: '' }),
      onHoverStart: () => {},
      onHoverEnd,
    });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    panelEl().dispatchEvent(new Event('mouseenter'));
    await openWordPopup();

    panelEl().dispatchEvent(new Event('mouseleave'));
    popup()!.dispatchEvent(new Event('mouseenter'));
    popup()!.dispatchEvent(new Event('mouseleave'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(popup()).not.toBeNull();

    panel.closeWordPopup();
    expect(popup()).toBeNull();
    expect(onHoverEnd).toHaveBeenCalledWith({ resume: false });
    expect(onHoverEnd).not.toHaveBeenCalledWith({ resume: true });
  });

  it('単語ポップアップは、リストの余白を押しても残り、リストの外を押す・行を押す・パネルを閉じると閉じる', async () => {
    const onSeek = vi.fn();
    panel = createTranscriptPanel({
      onSeek,
      onExplainWord: async () => ({ ok: true, senses: [], explanation: '' }),
    });
    panel.toggleOpen();
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const press = (el: Element): boolean => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));

    await openWordPopup();
    press(shadow().querySelector('.list')!);
    expect(popup()).not.toBeNull();
    press(document.body);
    expect(popup()).toBeNull();

    await openWordPopup();
    shadow().querySelector<HTMLDivElement>('.row')!.click();
    expect(popup()).toBeNull();
    expect(onSeek).toHaveBeenCalledTimes(1);

    await openWordPopup();
    shadow().querySelector<HTMLButtonElement>('.header .x')!.click();
    expect(popup()).toBeNull();
  });

  it('パネル内にいる間にポップアップが閉じても（Esc）再開は通知しない', async () => {
    const onHoverEnd = vi.fn();
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({ ok: true, senses: [], explanation: '' }),
      onHoverStart: () => {},
      onHoverEnd,
    });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    panelEl().dispatchEvent(new Event('mouseenter'));
    await openWordPopup();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(popup()).toBeNull();
    expect(onHoverEnd).not.toHaveBeenCalledWith({ resume: true });
  });

  it('clear() でポップアップが閉じたときは再開しない（resume:false）', async () => {
    const onHoverEnd = vi.fn();
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({ ok: true, senses: [], explanation: '' }),
      onHoverStart: () => {},
      onHoverEnd,
    });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    panelEl().dispatchEvent(new Event('mouseenter'));
    await openWordPopup();
    panelEl().dispatchEvent(new Event('mouseleave'));
    popup()!.dispatchEvent(new Event('mouseenter'));

    panel.clear();
    expect(popup()).toBeNull();
    expect(onHoverEnd).not.toHaveBeenCalledWith({ resume: true });
  });

  it('カーソルを乗せたまま ✕ でパネルを閉じてもホバー終了を通知する（止まったままにしない）', () => {
    const onHoverEnd = vi.fn();
    panel = createTranscriptPanel({ onSeek: () => {}, onHoverStart: () => {}, onHoverEnd });
    panel.setVisible(true);
    panelEl().dispatchEvent(new Event('mouseenter'));
    shadow().querySelector<HTMLButtonElement>('.header .x')!.click();
    expect(onHoverEnd).toHaveBeenCalledTimes(1);
    expect(onHoverEnd).toHaveBeenCalledWith({ resume: true });
    // 後から mouseleave が遅れて届いても二重に通知しない。
    panelEl().dispatchEvent(new Event('mouseleave'));
    expect(onHoverEnd).toHaveBeenCalledTimes(1);
  });

  it('通知先が未指定でもパネルの出入りで例外を出さない', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    expect(() => {
      panelEl().dispatchEvent(new Event('mouseenter'));
      panelEl().dispatchEvent(new Event('mouseleave'));
    }).not.toThrow();
  });
});

describe('createTranscriptPanel — 開閉トグルと開閉通知', () => {
  let panel: TranscriptPanel | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });

  afterEach(() => {
    panel?.destroy();
    panel = null;
  });

  const root = (): ShadowRoot => document.getElementById(HOST_ID)!.shadowRoot!;
  const panelHost = (): HTMLElement => root().querySelector<HTMLElement>('.host')!;
  const reopenBtn = (): HTMLButtonElement => root().querySelector<HTMLButtonElement>('.reopen')!;
  const closeBtn = (): HTMLButtonElement => root().querySelector<HTMLButtonElement>('.x')!;

  it('toggleOpen で開閉し、そのたびに onOpenChange が呼ばれる', () => {
    const changes: boolean[] = [];
    panel = createTranscriptPanel({ onSeek: () => {}, onOpenChange: (o) => changes.push(o) });
    expect(panelHost().style.display).toBe('none');
    panel.toggleOpen();
    expect(panelHost().style.display).toBe('');
    panel.toggleOpen();
    expect(panelHost().style.display).toBe('none');
    expect(changes).toEqual([true, false]);
  });

  it('☰ と Close で開閉したときも onOpenChange が呼ばれる', () => {
    const changes: boolean[] = [];
    panel = createTranscriptPanel({ onSeek: () => {}, onOpenChange: (o) => changes.push(o) });
    reopenBtn().click();
    closeBtn().click();
    expect(changes).toEqual([true, false]);
  });

  it('onOpenChange 未指定でも toggleOpen は例外を出さない', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    expect(() => panel!.toggleOpen()).not.toThrow();
  });

  it('occupiedRect は開いて表示中のときだけパネルの位置を返す（ポップアップを避けさせる用）', () => {
    panel = createTranscriptPanel({ onSeek: () => {} });
    panelHost().getBoundingClientRect = () => new DOMRect(880, 60, 300, 880);
    expect(panel.occupiedRect()).toBeNull(); // 最初は閉じている
    panel.toggleOpen();
    expect(panel.occupiedRect()).toEqual(new DOMRect(880, 60, 300, 880));
    panel.setVisible(false); // 作品ページ以外などでページ単位に隠したとき
    expect(panel.occupiedRect()).toBeNull();
    panel.setVisible(true);
    panel.toggleOpen();
    expect(panel.occupiedRect()).toBeNull();
  });
});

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
    // ボタンの後も入力欄にフォーカスを戻す（ボタンにフォーカスが残るとキーがサイトのショートカットへ届く）。
    expect(sh().activeElement).toBe(input());
    input().blur();
    sh().querySelector<HTMLButtonElement>('.search .next')!.click();
    expect(count().textContent).toBe('2/2');
    expect(sh().activeElement).toBe(input());
  });

  it('一致箇所を単語 span をまたいで塗り、曲がった引用符の一致も選択中として塗る', () => {
    class FakeHighlight {
      ranges: AbstractRange[] = [];
      add(r: AbstractRange): void { this.ranges.push(r); }
    }
    const g = globalThis as unknown as Record<string, unknown>;
    const had = { CSS: 'CSS' in g, Highlight: 'Highlight' in g, StaticRange: 'StaticRange' in g };
    const saved = { CSS: g.CSS, Highlight: g.Highlight, StaticRange: g.StaticRange };
    const highlights = new Map<string, FakeHighlight>();
    g.CSS = { highlights };
    g.Highlight = FakeHighlight;
    if (typeof g.StaticRange === 'undefined') {
      g.StaticRange = class {
        startContainer: Node; startOffset: number; endContainer: Node; endOffset: number;
        constructor(init: StaticRangeInit) {
          this.startContainer = init.startContainer; this.startOffset = init.startOffset;
          this.endContainer = init.endContainer; this.endOffset = init.endOffset;
        }
      };
    }
    const textOf = (r: AbstractRange): string => {
      const live = document.createRange();
      live.setStart(r.startContainer, r.startOffset);
      live.setEnd(r.endContainer, r.endOffset);
      return live.toString();
    };
    try {
      setup(['Look up there', 'I don’t know']);
      type('look up');
      const current = highlights.get('us-search-current')!;
      expect(current.ranges).toHaveLength(1);
      // 一致が多くても DOM 変更のたびに更新され続けないよう、生きた Range ではなく StaticRange で塗る。
      expect(current.ranges[0]).toBeInstanceOf(g.StaticRange as new (...a: never[]) => unknown);
      expect(textOf(current.ranges[0])).toBe('Look up');
      type("don't");
      expect(highlights.get('us-search-current')!.ranges.map(textOf)).toEqual(['don’t']);
      expect(highlights.get('us-search-hit')!.ranges).toHaveLength(0);
    } finally {
      panel?.destroy();
      panel = null;
      for (const k of ['CSS', 'Highlight', 'StaticRange'] as const) {
        if (had[k]) g[k] = saved[k]; else delete g[k];
      }
    }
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

  it('一致へ移動したスクロールのこだまで追従が再開しない', () => {
    const rows = setup(['I run', 'walk', 'talk']);
    const list = sh().querySelector<HTMLDivElement>('.list')!;
    rows[0].scrollIntoView = vi.fn(() => { list.scrollTop = 40; });
    type('run');
    list.dispatchEvent(new Event('scroll'));
    panel!.updateActiveByTime(30);
    expect(rows[2].scrollIntoView).not.toHaveBeenCalled();
  });

  it('日本語入力の変換中の Enter は検索の移動に使わない', () => {
    setup(['I run', 'walk', 'run']);
    type('run');
    expect(count().textContent).toBe('2/2');
    input().dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', isComposing: true, bubbles: true, composed: true, cancelable: true,
    }));
    expect(count().textContent).toBe('2/2');
  });

  it('全消去の後に一致する字幕が増えると、一番新しい一致を選ぶ', () => {
    setup(['I run']);
    type('run');
    panel!.clear();
    panel!.append({ id: 10, english: 'run here and run there', videoTime: 100 });
    expect(count().textContent).toBe('2/2');
  });
});

describe('createTranscriptPanel — ログインし直しのエラーに「ブラウザでログイン」ボタン', () => {
  let panel: TranscriptPanel | null = null;
  const AUTH: TranscriptMeaning = { ok: false, error: 'Claude Code で利用する Claude Pro アカウントにログインし直してください。', login: true };

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    panel?.destroy();
    panel = null;
  });

  const shadow = (): ShadowRoot => document.getElementById(HOST_ID)!.shadowRoot!;
  const rowsOf = (): HTMLDivElement[] => Array.from(shadow().querySelectorAll<HTMLDivElement>('.row'));
  const popup = (): HTMLDivElement | null => shadow().querySelector<HTMLDivElement>('.hover-popup');
  const move = (el: Element): void => void el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));

  it('単語ポップアップ: 上下段ともボタンが出て、押すとログインし、成功したら取り直す', async () => {
    let finish: (v: { ok: true }) => void = () => {};
    const onLogin = vi.fn(() => new Promise<{ ok: true }>((r) => { finish = r; }));
    const onExplainWord = vi.fn<() => Promise<TranscriptWordMeaning>>()
      .mockResolvedValueOnce(AUTH as TranscriptWordMeaning)
      .mockResolvedValueOnce({ ok: true, senses: [{ pos: 'V[T]', gloss: '壊す' }], explanation: '' });
    const onExplain = vi.fn<() => Promise<TranscriptMeaning>>()
      .mockResolvedValueOnce(AUTH)
      .mockResolvedValueOnce({ ok: true, translation: '頑張って', explanation: '' });
    const onSeek = vi.fn();
    panel = createTranscriptPanel({ onSeek, onExplainWord, onExplain, onLogin });
    panel.append({ id: 1, english: 'Break a leg', videoTime: 1 });
    wordsOf(rowsOf()[0])[0].click();
    await vi.advanceTimersByTimeAsync(1000);

    const buttons = popup()!.querySelectorAll<HTMLButtonElement>('.login-btn');
    expect(buttons).toHaveLength(2);
    expect(buttons[0].textContent).toBe('ブラウザでログイン');
    buttons[1].click();
    expect(onLogin).toHaveBeenCalledTimes(1);
    expect(onSeek).not.toHaveBeenCalled();
    const waiting = popup()!.querySelectorAll<HTMLButtonElement>('.login-btn');
    expect([...waiting].every((b) => b.disabled && b.textContent!.includes('完了してください'))).toBe(true);
    waiting[0].click();
    expect(onLogin).toHaveBeenCalledTimes(1); // 待機中は二重に頼まない

    finish({ ok: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(onExplainWord).toHaveBeenCalledTimes(2);
    expect(onExplain).toHaveBeenCalledTimes(2);
    expect(popup()!.querySelector('.login-btn')).toBeNull();
    expect(popup()!.textContent).toContain('頑張って');
  });

  it('ページの合成クリックや、表示の更新で外れた古いボタンではログインを頼まない', async () => {
    const onLogin = vi.fn().mockResolvedValue({ ok: true });
    panel = createTranscriptPanel({ onSeek: () => {}, onExplain: async () => AUTH, onLogin });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const row = rowsOf()[0];
    move(row.querySelector('.en')!);
    await vi.advanceTimersByTimeAsync(1000);
    const old = row.querySelector<HTMLButtonElement>('.row-meaning .login-btn')!;

    userClick.trusted = false;
    old.click();
    expect(onLogin).not.toHaveBeenCalled();

    userClick.trusted = true;
    row.dispatchEvent(new Event('mouseleave'));
    move(row.querySelector('.en')!); // 取り直しで表示を作り直す（古いボタンは外れる）
    await vi.advanceTimersByTimeAsync(1000);
    expect(old.isConnected).toBe(false);
    old.click();
    expect(onLogin).not.toHaveBeenCalled();
  });

  it('login の無いエラー（API キーなど）や onLogin 未指定ではボタンを出さない', async () => {
    panel = createTranscriptPanel({
      onSeek: () => {},
      onExplainWord: async () => ({ ok: false, error: 'APIキーが不正です。' }),
      onExplain: async () => AUTH,
    });
    panel.append({ id: 1, english: 'X', videoTime: 1 });
    wordsOf(rowsOf()[0])[0].click();
    await vi.advanceTimersByTimeAsync(1000);
    expect(popup()!.querySelector('.login-btn')).toBeNull();
  });

  it('行の解説: ボタンでログインし、失敗したら文言を替えて押し直せる。成功したら和訳を出す', async () => {
    const onLogin = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: 'ログインできませんでした。もう一度お試しください。', retry: true })
      .mockResolvedValueOnce({ ok: true });
    const onExplain = vi.fn<() => Promise<TranscriptMeaning>>()
      .mockResolvedValueOnce(AUTH)
      .mockResolvedValueOnce({ ok: true, translation: '取り直した和訳', explanation: '' });
    const onSeek = vi.fn();
    panel = createTranscriptPanel({ onSeek, onExplain, onLogin });
    panel.append({ id: 1, english: 'Hello there', videoTime: 1 });
    const row = rowsOf()[0];
    move(row.querySelector('.en')!);
    await vi.advanceTimersByTimeAsync(1000);

    const meaning = (): HTMLDivElement => row.querySelector<HTMLDivElement>('.row-meaning')!;
    meaning().querySelector<HTMLButtonElement>('.login-btn')!.click();
    expect(onSeek).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(meaning().querySelector('.rm-body.err')!.textContent).toBe('ログインできませんでした。もう一度お試しください。');

    meaning().querySelector<HTMLButtonElement>('.login-btn')!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(onLogin).toHaveBeenCalledTimes(2);
    expect(onExplain).toHaveBeenCalledTimes(2);
    expect(meaning().querySelector('.rm-trans')!.textContent).toBe('取り直した和訳');
  });
});

describe('字幕リストの単語ポップアップを動画上の字幕に重ねない', () => {
  const box = { left: 300, top: 200, width: 320, height: 300 };
  const rect = (top: number, bottom: number) => ({ left: 100, right: 500, top, bottom });

  it('避ける領域が無い・横や縦に重ならないときは動かさない', () => {
    const keep = { top: 200, height: 300 };
    expect(avoidVertically(box, null, 1000, 8)).toEqual(keep);
    expect(avoidVertically(box, { ...rect(300, 400), right: 290 }, 1000, 8)).toEqual(keep);
    expect(avoidVertically(box, rect(600, 700), 1000, 8)).toEqual(keep);
  });

  it('重なるときは字幕の上へ、上に入らなければ下へ置く', () => {
    expect(avoidVertically(box, rect(450, 550), 1000, 8)).toEqual({ top: 142, height: 300 });
    expect(avoidVertically(box, rect(250, 350), 1000, 8)).toEqual({ top: 358, height: 300 });
  });

  it('上下どちらにも入らなければ広い側に高さを詰め、狭すぎるときは元の位置のまま', () => {
    expect(avoidVertically(box, rect(250, 350), 500, 8)).toEqual({ top: 8, height: 234 });
    expect(avoidVertically(box, rect(120, 420), 500, 8)).toEqual({ top: 200, height: 300 });
  });

  it('ポップアップを開いている間だけ、字幕より手前の重なり順にする', async () => {
    vi.useFakeTimers();
    document.body.replaceChildren();
    const panel = createTranscriptPanel({
      onSeek: () => {},
      onExplain: async () => ({ ok: true, translation: '訳', explanation: '' }),
    });
    try {
      const host = document.getElementById(HOST_ID)!;
      const base = Number(host.style.zIndex);
      panel.append({ id: 1, english: 'Hello', videoTime: 1 });
      wordsOf(host.shadowRoot!.querySelector<HTMLDivElement>('.row')!)[0].click();
      await vi.advanceTimersByTimeAsync(1000);
      expect(Number(host.style.zIndex)).toBe(base + 1);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(Number(host.style.zIndex)).toBe(base);
    } finally { panel.destroy(); vi.useRealTimers(); }
  });
});

describe('単語ポップアップの文章を範囲選択できる', () => {
  it('user-select は text で、マウス操作を外側（全画面のプレイヤー）へ伝えない', () => {
    vi.useFakeTimers();
    document.body.replaceChildren();
    const panel = createTranscriptPanel({
      onSeek: vi.fn(),
      onExplain: vi.fn().mockResolvedValue({ ok: true, translation: '訳', explanation: '説明' }),
    });
    const outside: string[] = [];
    const types = ['mousedown', 'pointerdown', 'click', 'dblclick', 'selectstart'];
    const record = (e: Event): void => { outside.push(e.type); };
    for (const type of types) document.body.addEventListener(type, record);
    try {
      panel.append({ id: 1, english: 'ballsy', videoTime: 1 });
      const shadow = document.getElementById(HOST_ID)!.shadowRoot!;
      wordsOf(shadow.querySelector<HTMLDivElement>('.row')!)[0].click();
      vi.advanceTimersByTime(1000);
      const popup = shadow.querySelector('.hover-popup')!;
      for (const type of types) popup.firstElementChild!.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
      expect(outside).toEqual([]);
      const css = shadow.querySelector('style')!.textContent!;
      expect(css.match(/\n\.hover-popup \{[^}]*\}/)![0]).toMatch(/[\s;]user-select: text;/);
    } finally {
      for (const type of types) document.body.removeEventListener(type, record);
      panel.destroy();
      vi.useRealTimers();
    }
  });
});
