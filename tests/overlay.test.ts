// @vitest-environment jsdom
import { cambridgeUrl } from '../src/shared/dictionary';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createOverlay, type Overlay, type OverlayCallbacks } from '../src/content/overlay';
import { tokenizeLine } from '../src/shared/tokenize';

// jsdom の合成クリックは isTrusted=false。既定は本物のクリック扱いにし、偽クリックのテストだけ false にする。
const userClick = vi.hoisted(() => ({ trusted: true }));
vi.mock('../src/content/userClick', () => ({ isUserClick: () => userClick.trusted }));
beforeEach(() => {
  userClick.trusted = true;
});

const HOST_ID = 'useful-subtitle-overlay';

function noopCallbacks(): OverlayCallbacks {
  return {
    onLookup: () => {},
    onPlayAudio: () => {},
    onSeek: () => {},
  };
}

function shadow(): ShadowRoot {
  const host = document.getElementById(HOST_ID);
  return host!.shadowRoot!;
}

function replayBtn(): HTMLButtonElement | null {
  return shadow().querySelector<HTMLButtonElement>('.replay-btn');
}

describe('createOverlay — 字幕の頭から再生する▶ボタン', () => {
  let overlay: Overlay | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });

  afterEach(() => {
    overlay?.destroy();
    overlay = null;
  });

  it('Prime の画面固定配置と全画面への付け替えを維持する', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    const host = document.getElementById(HOST_ID)!;
    expect(host.parentElement).toBe(document.body);
    expect(host.style.position).toBe('fixed');
    const player = document.createElement('div');
    document.body.append(player);
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: player });
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(host.parentElement).toBe(player);
  });

  it('renderLine で▶ボタンが字幕の中に描画される', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    overlay.renderLine('Hello, world.', tokenizeLine('Hello, world.'), 12.5);
    expect(replayBtn()).not.toBeNull();
  });

  it("字幕の traipsin' は1語で出て、ポップアップのリンクは traipsing のページに向く", () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    overlay.renderLine("traipsin' around", tokenizeLine("traipsin' around"), 1);
    const word = shadow().querySelector<HTMLElement>('.word')!;
    expect(word.textContent).toBe("traipsin'");
    overlay.openPopup(word.getBoundingClientRect(), word.textContent!);
    expect(shadow().querySelector<HTMLAnchorElement>('.act-link')!.href).toMatch(/\/english\/traipsing$/);
  });

  it('▶クリックで onSeek が renderLine の videoTime で呼ばれる', () => {
    const seeks: number[] = [];
    overlay = createOverlay(
      { ...noopCallbacks(), onSeek: (t) => seeks.push(t) },
      { bottomPercent: 10, onBottomChange: () => {} },
    );
    overlay.renderLine('Hello there.', tokenizeLine('Hello there.'), 42);
    replayBtn()!.click();
    expect(seeks).toEqual([42]);
  });

  it('▶クリックで開いている単語ポップアップを閉じてから onSeek を呼ぶ（×を押さなくても消える）', () => {
    const order: string[] = [];
    overlay = createOverlay(
      { ...noopCallbacks(), onSeek: () => order.push(shadow().querySelector('.popup') ? 'seek:open' : 'seek:closed') },
      { bottomPercent: 10, onBottomChange: () => {} },
    );
    overlay.renderLine('Hello there.', tokenizeLine('Hello there.'), 42);
    overlay.openPopup(new DOMRect(0, 0, 10, 10), 'Hello');
    expect(shadow().querySelector('.popup')).not.toBeNull();
    replayBtn()!.click();
    expect(shadow().querySelector('.popup')).toBeNull();
    expect(order).toEqual(['seek:closed']);
  });

  it('renderLine を新しい videoTime で呼び直すと▶クリックは新しい時刻でシークする', () => {
    const seeks: number[] = [];
    overlay = createOverlay(
      { ...noopCallbacks(), onSeek: (t) => seeks.push(t) },
      { bottomPercent: 10, onBottomChange: () => {} },
    );
    overlay.renderLine('First line.', tokenizeLine('First line.'), 10);
    overlay.renderLine('Second line.', tokenizeLine('Second line.'), 25);
    replayBtn()!.click();
    expect(seeks).toEqual([25]);
  });

  it('clearLine 後は▶ボタンが消える', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    overlay.renderLine('Hello.', tokenizeLine('Hello.'), 7);
    expect(replayBtn()).not.toBeNull();
    overlay.clearLine();
    expect(replayBtn()).toBeNull();
  });

  it('videoTime=0 でも▶クリックで onSeek(0) が呼ばれる（動画未取得の保険）', () => {
    const seeks: number[] = [];
    overlay = createOverlay(
      { ...noopCallbacks(), onSeek: (t) => seeks.push(t) },
      { bottomPercent: 10, onBottomChange: () => {} },
    );
    overlay.renderLine('A.', tokenizeLine('A.'), 0);
    replayBtn()!.click();
    expect(seeks).toEqual([0]);
  });
});

describe('createOverlay — ポップアップを字幕に被せない', () => {
  let overlay: Overlay | null = null;
  let popupHeight = 200;
  const originalInnerHeight = window.innerHeight;
  const originalInnerWidth = window.innerWidth;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1000 });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
    popupHeight = 200;
    // jsdom はレイアウトしないので、ポップアップの寸法だけ与える（maxHeight を付けたらその高さに縮む）。
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.classList.contains('popup')) return 0;
        const max = parseFloat(this.style.maxHeight);
        return Number.isNaN(max) ? popupHeight : Math.min(popupHeight, max);
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) { return this.classList.contains('popup') ? 300 : 0; },
    });
  });

  afterEach(() => {
    overlay?.destroy();
    overlay = null;
    delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
    delete (HTMLElement.prototype as { offsetWidth?: number }).offsetWidth;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalInnerHeight });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalInnerWidth });
  });

  /** 字幕枠を top〜bottom（px）に置いた状態で描画する。 */
  const renderAt = (top: number, bottom: number): void => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    overlay.renderLine('First line\nsecond line', tokenizeLine('First line second line'), 0);
    shadow().querySelector<HTMLElement>('.subtitle')!.getBoundingClientRect =
      () => new DOMRect(300, top, 600, bottom - top);
  };
  const popupBox = (): { top: number; bottom: number; maxHeight: string } => {
    const popup = shadow().querySelector<HTMLElement>('.popup')!;
    const top = parseFloat(popup.style.top);
    return { top, bottom: top + popup.offsetHeight, maxHeight: popup.style.maxHeight };
  };

  it('字幕の 2 行目の語をクリックしても、字幕枠全体の上に置く（1 行目に被らない）', () => {
    renderAt(600, 760);
    // 2 行目の語（字幕枠の途中）。旧実装は語の真上＝ 1 行目に重なっていた。
    overlay!.openPopup(new DOMRect(500, 680, 60, 30), 'second');
    const box = popupBox();
    expect(box.bottom).toBeLessThanOrEqual(600);
    expect(box.top).toBe(600 - 8 - 200);
    expect(box.maxHeight).toBe('');
  });

  it('解説が見込みより長くても背は伸ばさず、開いたときの高さのまま中をスクロールさせる', () => {
    renderAt(600, 760);
    overlay!.openPopup(new DOMRect(500, 610, 60, 30), 'First');
    popupHeight = 420;
    overlay!.setPopupMeaning('long', []);
    const box = popupBox();
    expect(box.top).toBe(600 - 8 - 200);
    expect(box.maxHeight).toBe('200px');
    expect(shadow().querySelector<HTMLElement>('.popup')!.style.overflowY).toBe('auto');
  });

  it('結果が届くまでは測り直す（一文の和訳のスケルトンが後から入っても、その高さで固定する）', () => {
    renderAt(600, 760);
    overlay!.openPopup(new DOMRect(500, 610, 60, 30), 'First');
    popupHeight = 320; // 一文の和訳のスケルトンが加わった
    overlay!.setPopupSentence(null);
    popupHeight = 500; // 結果は見込みより長かった
    overlay!.setPopupMeaning('long', []);
    const box = popupBox();
    expect(box.top).toBe(600 - 8 - 320);
    expect(box.maxHeight).toBe('320px');
  });

  describe('右側の字幕リストにも被せない', () => {
    // 字幕リスト（右端・幅 300px）が x=880〜1180 を占めている状態。
    let panelRect: DOMRect | null = new DOMRect(880, 60, 300, 880);
    const renderWithPanel = (top: number, bottom: number): void => {
      overlay = createOverlay(noopCallbacks(), {
        bottomPercent: 10,
        onBottomChange: () => {},
        getAvoidRect: () => panelRect,
      });
      overlay.renderLine('First line', tokenizeLine('First line'), 0);
      shadow().querySelector<HTMLElement>('.subtitle')!.getBoundingClientRect =
        () => new DOMRect(300, top, 600, bottom - top);
    };
    const popupLeft = (): number => parseFloat(shadow().querySelector<HTMLElement>('.popup')!.style.left);
    beforeEach(() => { panelRect = new DOMRect(880, 60, 300, 880); });

    it('字幕右端の語でも、ポップアップを字幕リストの左側に収める', () => {
      renderWithPanel(600, 700);
      // 語の中央 x=860 → 本来の左端は 860-150=710、右端 1010 がリスト（880〜）に食い込む。
      overlay!.openPopup(new DOMRect(830, 610, 60, 30), 'line');
      expect(popupLeft() + 300).toBeLessThanOrEqual(880 - 8);
      expect(popupLeft()).toBe(880 - 8 - 300);
    });

    it('字幕リストに届かない位置なら、従来どおり語の真上に置く', () => {
      renderWithPanel(600, 700);
      overlay!.openPopup(new DOMRect(400, 610, 60, 30), 'First');
      expect(popupLeft()).toBe(430 - 150);
    });

    it('字幕リストを閉じているときは右へ寄せない', () => {
      panelRect = null;
      renderWithPanel(600, 700);
      overlay!.openPopup(new DOMRect(830, 610, 60, 30), 'line');
      expect(popupLeft()).toBe(860 - 150);
    });
  });

  it('字幕の上に入らなければ、字幕の下に置く', () => {
    renderAt(100, 220);
    overlay!.openPopup(new DOMRect(500, 110, 60, 30), 'Hello');
    const box = popupBox();
    expect(box.top).toBe(220 + 8);
    expect(box.top).toBeGreaterThanOrEqual(220);
  });

  it('上下どちらにも入らなければ、広い側に高さを詰めて置く（中はスクロール）', () => {
    popupHeight = 900;
    renderAt(400, 560);
    overlay!.openPopup(new DOMRect(500, 410, 60, 30), 'Hello');
    const box = popupBox();
    // 上の余白 400-16=384 より下の余白 1000-560-16=424 の方が広いので、下側に詰める。
    expect(box.maxHeight).toBe('424px');
    expect(box.top).toBe(560 + 8);
    expect(box.bottom).toBeLessThanOrEqual(1000 - 8);
    expect(shadow().querySelector<HTMLElement>('.popup')!.style.overflowY).toBe('auto');
  });

  it('次に背の低い内容で開き直したら、詰めた高さを解除する', () => {
    popupHeight = 900;
    renderAt(400, 560);
    overlay!.openPopup(new DOMRect(500, 410, 60, 30), 'Hello');
    popupHeight = 150;
    overlay!.openPopup(new DOMRect(500, 410, 60, 30), 'Hi');
    const box = popupBox();
    expect(box.maxHeight).toBe('');
    expect(box.bottom).toBeLessThanOrEqual(400);
  });

  it('解説が届いて内容が縮んでも、背の高さと位置を保つ（単語・発音記号がずれない）', () => {
    renderAt(600, 760);
    popupHeight = 300; // 読み込み中（スケルトン込み）の高さ
    overlay!.openPopup(new DOMRect(500, 610, 60, 30), 'First');
    const before = popupBox().top;
    expect(before).toBe(600 - 8 - 300);
    popupHeight = 220; // 実際の解説はスケルトンの見込みより短かった
    overlay!.setPopupMeaning('short', []);
    const popup = shadow().querySelector<HTMLElement>('.popup')!;
    expect(popup.style.minHeight).toBe('300px');
    expect(parseFloat(popup.style.top)).toBe(before);
  });

  it('閉じて開き直したら、前のポップアップの高さは引き継がない', () => {
    renderAt(600, 760);
    popupHeight = 400;
    overlay!.openPopup(new DOMRect(500, 610, 60, 30), 'First');
    overlay!.hidePopup();
    popupHeight = 200;
    overlay!.openPopup(new DOMRect(500, 610, 60, 30), 'line');
    const popup = shadow().querySelector<HTMLElement>('.popup')!;
    expect(popup.style.minHeight).toBe('');
    expect(parseFloat(popup.style.top)).toBe(600 - 8 - 200);
  });
});

describe('createOverlay — ポップアップの発音ボタン', () => {
  let overlay: Overlay | null = null;
  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });
  afterEach(() => {
    overlay?.destroy();
    overlay = null;
  });

  it('発音ボタンは絵文字ではなく SVG アイコンで、押すと選択語と音源で再生を依頼する', () => {
    const plays: Array<[string, string | null]> = [];
    overlay = createOverlay(
      { ...noopCallbacks(), onPlayAudio: (s, url) => plays.push([s, url]) },
      { bottomPercent: 10, onBottomChange: () => {} },
    );
    overlay.openPopup(new DOMRect(100, 100, 50, 20), 'staircase');
    overlay.setPopupWordInfo('ˈster.keɪs', 'https://x/staircase.mp3');
    const btn = shadow().querySelector<HTMLButtonElement>('.audio-btn')!;
    expect(btn.querySelector('svg')).not.toBeNull();
    expect(btn.textContent).toBe('');
    expect(btn.getAttribute('aria-label')).toBe('発音を再生');
    btn.click();
    expect(plays).toEqual([['staircase', 'https://x/staircase.mp3']]);
  });
});

describe('createOverlay — Cambridge へのリンク', () => {
  let overlay: Overlay | null = null;
  afterEach(() => {
    overlay?.destroy();
    overlay = null;
  });

  it('辞書を引けた見出し語が選択語と違えば（strips → strip）、リンクをその語のページに向け直す', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    overlay.openPopup(new DOMRect(100, 100, 50, 20), 'strips');
    const link = () => shadow().querySelector<HTMLAnchorElement>('.act-link')!;
    expect(link().href).toBe(cambridgeUrl('strips'));
    overlay.setPopupWordInfo('strɪp', 'https://x/strip.mp3', 'strip');
    expect(link().href).toBe(cambridgeUrl('strip'));
  });

  it('解説が原形の動詞（soiled → soil）で書かれたらリンクを原形のページへ向け、後から届く発音で戻さない', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    overlay.openPopup(new DOMRect(100, 100, 50, 20), 'soiled');
    const link = () => shadow().querySelector<HTMLAnchorElement>('.act-link')!;
    overlay.setPopupMeaning('soil の過去形。', [{ pos: 'V[T]', gloss: '汚す' }], 'soil');
    expect(link().href).toBe(cambridgeUrl('soil'));
    overlay.setPopupWordInfo('sɔɪld', 'https://x/soiled.mp3', 'soiled-x');
    expect(link().href).toBe(cambridgeUrl('soil'));
    overlay.openPopup(new DOMRect(100, 100, 50, 20), 'strips');
    overlay.setPopupWordInfo('strɪp', 'https://x/strip.mp3', 'strip');
    expect(link().href).toBe(cambridgeUrl('strip'));
  });

  it('変化形では「→ 原形」と原形の🔊を並べ、元の形の🔊も残す', () => {
    const played: Array<[string, string | null]> = [];
    overlay = createOverlay(
      { ...noopCallbacks(), onPlayAudio: (w, url) => void played.push([w, url]) },
      { bottomPercent: 10, onBottomChange: () => {} },
    );
    overlay.openPopup(new DOMRect(100, 100, 50, 20), 'went');
    const base = () => shadow().querySelector<HTMLElement>('.popup .base')!;
    expect(base().hidden).toBe(true);
    overlay.setPopupWordInfo('went', 'https://x/went.mp3');
    overlay.setPopupMeaning('go の過去形。', [{ pos: 'V[I]', gloss: '行く' }], 'go');
    expect(base().hidden).toBe(false);
    overlay.setPopupBase({ word: 'go', ipa: 'ɡoʊ', audioUrl: 'https://x/go.mp3' });
    expect(base().textContent).toBe('→go/ɡoʊ/');
    expect(shadow().querySelector<HTMLAnchorElement>('.act-link')!.href).toBe(cambridgeUrl('go'));
    for (const b of shadow().querySelectorAll<HTMLButtonElement>('.popup .audio-btn')) b.click();
    expect(played).toEqual([['went', 'https://x/went.mp3'], ['go', 'https://x/go.mp3']]);
    // 次の単語には残さない。
    overlay.openPopup(new DOMRect(100, 100, 50, 20), 'table');
    expect(base().hidden).toBe(true);
  });

  it('辞書から分かる原形はすぐ出し、解説が別の原形を示したらそちらに替える（leaves）', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    overlay.openPopup(new DOMRect(100, 100, 50, 20), 'leaves');
    const word = () => shadow().querySelector('.popup .base-word')!.textContent;
    overlay.setPopupWordInfo(null, null, 'leave', { word: 'leave', ipa: 'liːv', audioUrl: null });
    expect(word()).toBe('leave');
    overlay.setPopupMeaning('葉。', [], 'leaf');
    expect(word()).toBe('leaf');
    expect(shadow().querySelector<HTMLAnchorElement>('.act-link')!.href).toBe(cambridgeUrl('leaf'));
  });

  it('見出し語が付かなければリンクは選択語のまま', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    overlay.openPopup(new DOMRect(100, 100, 50, 20), 'staircase');
    overlay.setPopupWordInfo('ˈster.keɪs', 'https://x/staircase.mp3');
    expect(shadow().querySelector<HTMLAnchorElement>('.act-link')!.href).toBe(cambridgeUrl('staircase'));
  });
});

describe('createOverlay — 字幕ホバーの通知', () => {
  let overlay: Overlay | null = null;
  let starts: number;
  let ends: Array<{ resume: boolean }>;

  const subtitleEl = (): HTMLDivElement => shadow().querySelector<HTMLDivElement>('.subtitle')!;
  const enter = (): void => void subtitleEl().dispatchEvent(new MouseEvent('mouseenter'));
  const leave = (): void => void subtitleEl().dispatchEvent(new MouseEvent('mouseleave'));
  const open = (): void => void overlay!.openPopup(new DOMRect(0, 0, 10, 10), 'hello');

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    starts = 0;
    ends = [];
    overlay = createOverlay(
      {
        ...noopCallbacks(),
        onHoverStart: () => void starts++,
        onHoverEnd: (o) => void ends.push(o),
      },
      { bottomPercent: 10, onBottomChange: () => {} },
    );
    overlay.renderLine('Hello there.', tokenizeLine('Hello there.'), 1);
  });

  afterEach(() => {
    overlay?.destroy();
    overlay = null;
  });

  it('字幕枠に入ると onHoverStart、出ると onHoverEnd({resume:true})', () => {
    enter();
    expect(starts).toBe(1);
    leave();
    expect(ends).toEqual([{ resume: true }]);
  });

  it('ポップアップが開いている間は字幕枠から出ても onHoverEnd を呼ばない', () => {
    enter();
    open();
    leave();
    expect(ends).toEqual([]);
  });

  it('枠外で×を押してポップアップを閉じると onHoverEnd({resume:true})', () => {
    enter();
    open();
    leave();
    shadow().querySelector<HTMLDivElement>('.popup .close')!.click();
    expect(ends).toEqual([{ resume: true }]);
  });

  it('枠外で Esc でポップアップを閉じると onHoverEnd({resume:true})', () => {
    enter();
    open();
    leave();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(ends).toEqual([{ resume: true }]);
  });

  it('枠内でポップアップを閉じたら通知せず、その後出たときに通知する', () => {
    enter();
    open();
    shadow().querySelector<HTMLDivElement>('.popup .close')!.click();
    expect(ends).toEqual([]);
    leave();
    expect(ends).toEqual([{ resume: true }]);
  });

  it('ポップアップの外側クリックで閉じると onHoverEnd({resume:false})', () => {
    enter();
    open();
    leave();
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(ends).toEqual([{ resume: false }]);
  });

  it('clearLine では再開を通知しない（ポップアップ無し）', () => {
    enter();
    overlay!.clearLine();
    leave();
    expect(ends).toEqual([{ resume: false }]);
  });

  it('枠外へはみ出すフレーズドラッグ中は通知せず、選択を終えたときに通知する', () => {
    enter();
    shadow().querySelector<HTMLSpanElement>('.word')!.dispatchEvent(new MouseEvent('mousedown'));
    leave();
    expect(ends).toEqual([]);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(ends).toEqual([{ resume: true }]);
  });

  it('ドラッグ中に枠外へ出て clearLine された後の mouseup では再開を通知しない', () => {
    enter();
    shadow().querySelector<HTMLSpanElement>('.word')!.dispatchEvent(new MouseEvent('mousedown'));
    leave();
    overlay!.clearLine();
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(ends).not.toContainEqual({ resume: true });
  });

  it('destroy で開いているポップアップを閉じても resume:false にとどめる', () => {
    enter();
    open();
    leave();
    overlay!.destroy();
    overlay = null;
    expect(ends).toEqual([{ resume: false }]);
  });

  it('clearLine でポップアップが閉じても resume:false にとどめる', () => {
    enter();
    open();
    overlay!.clearLine();
    expect(ends).toEqual([{ resume: false }]);
  });

  it('次の字幕描画でポップアップが閉じても resume:false にとどめる', () => {
    enter();
    open();
    leave();
    overlay!.renderLine('Next line.', tokenizeLine('Next line.'), 2);
    expect(ends).toEqual([{ resume: false }]);
  });

  it('ポップアップが無ければ hidePopup しても通知しない', () => {
    overlay!.hidePopup();
    expect(ends).toEqual([]);
  });
});

describe('createOverlay — つまみのドラッグで字幕を上下に動かす', () => {
  let overlay: Overlay | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });

  afterEach(() => {
    overlay?.destroy();
    overlay = null;
  });

  const posControls = (): HTMLElement => shadow().querySelector<HTMLElement>('.pos-controls')!;
  const handle = (): HTMLElement => shadow().querySelector<HTMLElement>('.pos-handle')!;
  const subtitleEl = (): HTMLElement => shadow().querySelector<HTMLElement>('.subtitle')!;
  const bottom = (): number => parseFloat(subtitleEl().style.bottom);

  // jsdom はレイアウトしないので、基準枠（host）の高さを固定する。
  const fixHostHeight = (h: number): void => {
    const host = document.getElementById(HOST_ID)!;
    host.getBoundingClientRect = () => new DOMRect(0, 0, 800, h);
  };

  // jsdom の PointerEvent は buttons の既定が 0 なので、押下中のイベントは buttons: 1 を渡す。
  const pointer = (target: EventTarget, type: string, clientY: number): PointerEvent => {
    const e = new PointerEvent(type, {
      pointerId: 1, button: 0, clientY, bubbles: true, composed: true, cancelable: true,
      buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
    });
    target.dispatchEvent(e);
    return e;
  };

  const setup = (bottomPercent = 10): number[] => {
    const saved: number[] = [];
    overlay = createOverlay(noopCallbacks(), {
      bottomPercent,
      onBottomChange: (p) => saved.push(p),
    });
    fixHostHeight(1000);
    overlay.renderLine('Hello, world.', tokenizeLine('Hello, world.'), 0);
    return saved;
  };

  it('つまみが ▲ と ▼ の間に描画される', () => {
    setup();
    const kids = [...posControls().children] as HTMLElement[];
    expect(kids.map((k) => k.className)).toEqual(['pos-btn', 'pos-handle', 'pos-btn']);
    expect(kids.map((k) => k.textContent)).toEqual(['▲', '⠿', '▼']);
  });

  it('上へ 100px ドラッグすると高さ 1000px に対して 10% 上がる', () => {
    setup(10);
    pointer(handle(), 'pointerdown', 500);
    pointer(document, 'pointermove', 400);
    expect(bottom()).toBeCloseTo(20);
    pointer(document, 'pointermove', 550);
    expect(bottom()).toBeCloseTo(5);
  });

  it('下限 2% と上限 85% を超えない', () => {
    setup(10);
    pointer(handle(), 'pointerdown', 500);
    pointer(document, 'pointermove', -5000);
    expect(bottom()).toBe(85);
    pointer(document, 'pointermove', 5000);
    expect(bottom()).toBe(2);
  });

  it('ドラッグ中は保存せず、離したときに最終位置を 1 回だけ保存する', () => {
    const saved = setup(10);
    pointer(handle(), 'pointerdown', 500);
    pointer(document, 'pointermove', 450);
    pointer(document, 'pointermove', 400);
    expect(saved).toEqual([]);
    pointer(document, 'pointerup', 400);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toBeCloseTo(20);
    // 離した後の移動では動かない。
    pointer(document, 'pointermove', 100);
    expect(bottom()).toBeCloseTo(20);
    expect(saved).toHaveLength(1);
  });

  it('動かさずに離したときは保存しない', () => {
    const saved = setup(10);
    pointer(handle(), 'pointerdown', 500);
    pointer(document, 'pointerup', 500);
    expect(saved).toEqual([]);
  });

  it('pointercancel でも見えている位置を保存して終わる', () => {
    const saved = setup(10);
    pointer(handle(), 'pointerdown', 500);
    pointer(document, 'pointermove', 400);
    pointer(document, 'pointercancel', 400);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toBeCloseTo(20);
  });

  it('ドラッグ中に字幕が消えてもドラッグは続き、離すと保存される', () => {
    const saved = setup(10);
    pointer(handle(), 'pointerdown', 500);
    overlay!.clearLine();
    expect(subtitleEl().hidden).toBe(true);
    pointer(document, 'pointermove', 300);
    pointer(document, 'pointerup', 300);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toBeCloseTo(30);
    overlay!.renderLine('Next line.', tokenizeLine('Next line.'), 1);
    expect(bottom()).toBeCloseTo(30);
  });

  it('ドラッグ開始で単語のポップアップを閉じる', () => {
    setup(10);
    overlay!.openPopup(new DOMRect(0, 0, 10, 10), 'Hello');
    expect(shadow().querySelector('.popup')).not.toBeNull();
    pointer(handle(), 'pointerdown', 500);
    expect(shadow().querySelector('.popup')).toBeNull();
  });

  it('つまみの pointerdown は既定動作を止める（再生切り替え・文字選択を防ぐ）', () => {
    setup(10);
    const e = pointer(handle(), 'pointerdown', 500);
    expect(e.defaultPrevented).toBe(true);
  });

  it('左ボタン以外ではドラッグを始めない', () => {
    setup(10);
    handle().dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 1, button: 2, clientY: 500, bubbles: true, composed: true, cancelable: true,
    }));
    pointer(document, 'pointermove', 400);
    expect(bottom()).toBe(10);
  });

  it('▲▼ ボタンは今までどおり 6% ずつ動かして保存する', () => {
    const saved = setup(10);
    const [up, , down] = [...posControls().children] as HTMLElement[];
    up.click();
    expect(bottom()).toBe(16);
    down.click();
    expect(bottom()).toBe(10);
    expect(saved).toEqual([16, 10]);
  });

  it('ボタンが離されたまま pointermove が来たら（pointerup の取りこぼし）ドラッグを終えて 1 回保存する', () => {
    const saved = setup(10);
    pointer(handle(), 'pointerdown', 500);
    pointer(document, 'pointermove', 400);
    document.dispatchEvent(new PointerEvent('pointermove', {
      pointerId: 1, button: 0, buttons: 0, clientY: 300, bubbles: true, composed: true, cancelable: true,
    }));
    expect(saved).toHaveLength(1);
    expect(saved[0]).toBeCloseTo(20);
    pointer(document, 'pointermove', 100);
    expect(bottom()).toBeCloseTo(20);
    expect(saved).toHaveLength(1);
  });

  it('ドラッグ中に destroy しても、その後のポインタ操作で保存も例外も起きない', () => {
    const saved = setup(10);
    pointer(handle(), 'pointerdown', 500);
    pointer(document, 'pointermove', 400);
    overlay!.destroy();
    overlay = null;
    expect(() => {
      pointer(document, 'pointermove', 300);
      pointer(document, 'pointerup', 300);
    }).not.toThrow();
    expect(saved).toEqual([]);
  });

  describe('字幕ホバーの一時停止との関係', () => {
    let ends: Array<{ resume: boolean }>;

    const setupWithHover = (): void => {
      ends = [];
      overlay = createOverlay(
        { ...noopCallbacks(), onHoverEnd: (o) => void ends.push(o) },
        { bottomPercent: 10, onBottomChange: () => {} },
      );
      fixHostHeight(1000);
      overlay.renderLine('Hello, world.', tokenizeLine('Hello, world.'), 0);
    };
    const enter = (): void => void subtitleEl().dispatchEvent(new MouseEvent('mouseenter'));
    const leave = (): void => void subtitleEl().dispatchEvent(new MouseEvent('mouseleave'));

    it('つまみのドラッグ中に字幕枠を出ても通知せず、離したときに resume:true を 1 回通知する', () => {
      setupWithHover();
      enter();
      pointer(handle(), 'pointerdown', 500);
      pointer(document, 'pointermove', 400);
      leave();
      expect(ends).toEqual([]);
      pointer(document, 'pointerup', 400);
      expect(ends).toEqual([{ resume: true }]);
    });

    it('字幕枠から出ずに離したときは通知しない', () => {
      setupWithHover();
      enter();
      pointer(handle(), 'pointerdown', 500);
      pointer(document, 'pointermove', 400);
      pointer(document, 'pointerup', 400);
      expect(ends).toEqual([]);
    });

    // つまみのドラッグは clearLine 後も意図的に続く。clearLine の時点で resume:false が送られ
    // 一時停止の記録は消えているので、離したときの 2 回目（resume:true）は hoverPause.end の
    // `if (!v) return` で何もしない（勝手に再生は始まらない）。
    it('ドラッグ中に clearLine → 枠外へ出て離すと resume:false の後に resume:true を 1 回通知する', () => {
      setupWithHover();
      enter();
      pointer(handle(), 'pointerdown', 500);
      overlay!.clearLine();
      leave();
      pointer(document, 'pointerup', 500);
      expect(ends).toEqual([{ resume: false }, { resume: true }]);
    });
  });
});

describe('createOverlay — 字幕の下の巻き戻しボタン', () => {
  let overlay: Overlay | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });

  afterEach(() => {
    overlay?.destroy();
    overlay = null;
  });

  const bar = (): HTMLElement => shadow().querySelector<HTMLElement>('.rewind-bar')!;
  const buttons = (): HTMLButtonElement[] =>
    [...bar().querySelectorAll<HTMLButtonElement>('.skip-back')];
  const forwardButtons = (): HTMLButtonElement[] =>
    [...bar().querySelectorAll<HTMLButtonElement>('.skip-forward')];

  it('巻き戻しは ↺10・↺5 の順に並ぶ（5秒が再生ボタン寄り）', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    expect(buttons().map((b) => b.textContent)).toEqual(['↺10', '↺5']);
    expect(buttons().map((b) => b.title)).toEqual(['10秒戻る', '5秒戻る']);
  });

  it('早送りは ↻5・↻10 の順に並ぶ（5秒が再生ボタン寄り）', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    expect(forwardButtons().map((b) => b.textContent)).toEqual(['↻5', '↻10']);
    expect(forwardButtons().map((b) => b.title)).toEqual(['5秒進む', '10秒進む']);
  });

  it('↺10・↺5・再生/一時停止・↻5・↻10・字幕位置のつまみの順に並ぶ', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    const kids = [...bar().children] as HTMLElement[];
    expect(kids.map((k) => k.textContent)).toEqual(['↺10', '↺5', '', '↻5', '↻10', '⠿']);
    expect(kids[2].classList.contains('play-toggle')).toBe(true);
    expect(kids[5].classList.contains('pos-handle')).toBe(true);
    expect(kids[5].title).toBe('ドラッグで字幕を上下に移動');
  });

  it('再生/一時停止ボタンの中心が画面中央に来るよう、バーの右端を 50% + 156px に合わせる', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    const css = shadow().querySelector('style')!.textContent ?? '';
    // 156 = ボタン幅 44 の半分 22 + (すき間 6 + 早送りボタン幅 44) × 2 + すき間 6 + つまみ幅 28
    expect(css).toMatch(/\.rewind-bar \.bar-handle\s*\{[^}]*width:\s*28px/);
    expect(css).toMatch(/\.play-toggle\s*\{[^}]*width:\s*44px/);
    expect(css).toMatch(/\.skip-btn\s*\{[^}]*width:\s*44px/);
    expect(css).toMatch(/\.rewind-bar\s*\{[^}]*gap:\s*6px/);
    expect(css).toMatch(/\.rewind-bar\s*\{[^}]*left:\s*50%;\s*transform:\s*translateX\(calc\(-100% \+ 156px\)\)/);
  });

  describe('字幕リストの開閉ボタン', () => {
    const listToggle = (): HTMLButtonElement | null =>
      bar().querySelector<HTMLButtonElement>('.list-toggle');
    const withList = (onToggleTranscript: () => void = () => {}): Overlay =>
      createOverlay(
        { ...noopCallbacks(), onToggleTranscript },
        { bottomPercent: 10, onBottomChange: () => {} },
      );

    it('onToggleTranscript 指定時はバーの左端に並ぶ', () => {
      overlay = withList();
      const kids = [...bar().children] as HTMLElement[];
      expect(kids).toHaveLength(7);
      expect(kids[0].classList.contains('list-toggle')).toBe(true);
      expect(kids[1].textContent).toBe('↺10');
      expect(kids[3].classList.contains('play-toggle')).toBe(true);
      expect(kids[5].textContent).toBe('↻10');
      expect(kids[6].classList.contains('pos-handle')).toBe(true);
    });

    it('onToggleTranscript 未指定ならボタンを出さない', () => {
      overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
      expect(listToggle()).toBeNull();
    });

    it('Ask ボタンもあるときも左端に並び、再生/一時停止ボタンが中央に残る', () => {
      overlay = createOverlay(
        { ...noopCallbacks(), onToggleTranscript: () => {}, onAsk: () => new Promise(() => {}) },
        { bottomPercent: 10, onBottomChange: () => {} },
      );
      const kids = [...bar().children] as HTMLElement[];
      expect(kids.map((k) => k.textContent)).toEqual(['', '↺10', '↺5', '', '↻5', '↻10', 'Ask', '⠿']);
      expect(kids[0].classList.contains('list-toggle')).toBe(true);
      const css = shadow().querySelector('style')!.textContent ?? '';
      // 206 = 156 + Ask ボタン幅 44 + すき間 6（左端の開閉ボタンは右端基準の計算に影響しない）
      expect(css).toMatch(/\.rewind-bar\.has-ask\s*\{[^}]*transform:\s*translateX\(calc\(-100% \+ 206px\)\)/);
      expect(css).not.toContain('has-list');
    });

    it('クリックで onToggleTranscript が呼ばれる', () => {
      let toggles = 0;
      overlay = withList(() => toggles++);
      listToggle()!.click();
      expect(toggles).toBe(1);
    });

    it('初期は閉じた状態で、setTranscriptOpen で点灯とラベルが切り替わる', () => {
      overlay = withList();
      const btn = listToggle()!;
      expect(btn.classList.contains('open')).toBe(false);
      expect(btn.getAttribute('aria-pressed')).toBe('false');
      expect(btn.title).toBe('字幕リストを開く');
      expect(btn.querySelector('svg')).not.toBeNull();
      overlay.setTranscriptOpen(true);
      expect(btn.classList.contains('open')).toBe(true);
      expect(btn.getAttribute('aria-pressed')).toBe('true');
      expect(btn.title).toBe('字幕リストを閉じる');
      expect(btn.getAttribute('aria-label')).toBe('字幕リストを閉じる');
      overlay.setTranscriptOpen(false);
      expect(btn.classList.contains('open')).toBe(false);
      expect(btn.title).toBe('字幕リストを開く');
    });

    it('ボタンが無いときの setTranscriptOpen は例外を出さない', () => {
      overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
      expect(() => overlay!.setTranscriptOpen(true)).not.toThrow();
    });

    it('mousedown の既定動作を止め、クリックでフォーカスを取らない', () => {
      overlay = withList();
      const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      listToggle()!.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(true);
    });

    it('クリックで開いている単語ポップアップを閉じる', () => {
      overlay = withList();
      overlay.openPopup(new DOMRect(0, 0, 10, 10), 'Hello');
      listToggle()!.click();
      expect(shadow().querySelector('.popup')).toBeNull();
    });
  });

  describe('再生/一時停止ボタン', () => {
    const toggle = (): HTMLButtonElement => bar().querySelector<HTMLButtonElement>('.play-toggle')!;

    it('初期状態は再生中とみなし、一時停止ボタンとして表示する', () => {
      overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
      expect(toggle().title).toBe('一時停止');
      expect(toggle().getAttribute('aria-label')).toBe('一時停止');
      expect(toggle().querySelectorAll('svg path')).toHaveLength(2);
    });

    it('setPlaying(false) で再生ボタン、setPlaying(true) で一時停止ボタンに切り替わる', () => {
      overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
      overlay.setPlaying(false);
      expect(toggle().title).toBe('再生');
      expect(toggle().querySelectorAll('svg path')).toHaveLength(1);
      overlay.setPlaying(true);
      expect(toggle().title).toBe('一時停止');
      expect(toggle().querySelectorAll('svg path')).toHaveLength(2);
    });

    it('クリックで onTogglePlay が呼ばれ、巻き戻しは呼ばれない', () => {
      let toggles = 0;
      const rewinds: number[] = [];
      overlay = createOverlay(
        { ...noopCallbacks(), onTogglePlay: () => toggles++, onRewind: (s) => rewinds.push(s) },
        { bottomPercent: 10, onBottomChange: () => {} },
      );
      toggle().click();
      expect(toggles).toBe(1);
      expect(rewinds).toEqual([]);
    });

    it('onTogglePlay 未指定でもクリックで例外を出さない', () => {
      overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
      expect(() => toggle().click()).not.toThrow();
    });

    it('mousedown の既定動作を止め、クリックでフォーカスを取らない', () => {
      overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
      const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      toggle().dispatchEvent(e);
      expect(e.defaultPrevented).toBe(true);
    });

    it('クリックで開いている単語ポップアップを閉じる', () => {
      overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
      overlay.openPopup(new DOMRect(0, 0, 10, 10), 'Hello');
      toggle().click();
      expect(shadow().querySelector('.popup')).toBeNull();
    });
  });

  describe('下のつまみのドラッグ', () => {
    const barHandle = (): HTMLElement => bar().querySelector<HTMLElement>('.pos-handle')!;
    const bottom = (): number =>
      parseFloat(shadow().querySelector<HTMLElement>('.subtitle')!.style.bottom);
    const pointer = (target: EventTarget, type: string, clientY: number): PointerEvent => {
      const e = new PointerEvent(type, {
        pointerId: 1, button: 0, clientY, bubbles: true, composed: true, cancelable: true,
        buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
      });
      target.dispatchEvent(e);
      return e;
    };
    const setup = (): number[] => {
      const saved: number[] = [];
      overlay = createOverlay(noopCallbacks(), {
        bottomPercent: 10,
        onBottomChange: (p) => saved.push(p),
      });
      document.getElementById(HOST_ID)!.getBoundingClientRect = () => new DOMRect(0, 0, 800, 1000);
      overlay.renderLine('Hello, world.', tokenizeLine('Hello, world.'), 0);
      return saved;
    };

    it('ドラッグで字幕とバーが一緒に動き、離したときに 1 回だけ保存する', () => {
      const saved = setup();
      const down = pointer(barHandle(), 'pointerdown', 500);
      expect(down.defaultPrevented).toBe(true);
      pointer(document, 'pointermove', 400);
      expect(bottom()).toBeCloseTo(20);
      expect(parseFloat(bar().style.getPropertyValue('--sub-bottom'))).toBeCloseTo(20);
      expect(saved).toEqual([]);
      pointer(document, 'pointerup', 400);
      expect(saved).toHaveLength(1);
      expect(saved[0]).toBeCloseTo(20);
    });

    it('字幕が消えている合間でもドラッグできる', () => {
      const saved = setup();
      overlay!.clearLine();
      pointer(barHandle(), 'pointerdown', 500);
      pointer(document, 'pointermove', 300);
      pointer(document, 'pointerup', 300);
      expect(saved).toHaveLength(1);
      expect(saved[0]).toBeCloseTo(30);
    });

    it('つまみを押しても巻き戻しは呼ばれない', () => {
      const rewinds: number[] = [];
      overlay = createOverlay(
        { ...noopCallbacks(), onRewind: (s) => rewinds.push(s) },
        { bottomPercent: 10, onBottomChange: () => {} },
      );
      barHandle().click();
      expect(rewinds).toEqual([]);
    });
  });

  it('クリックで onRewind が 10 / 5 で呼ばれ、早送りは呼ばれない', () => {
    const rewinds: number[] = [];
    const forwards: number[] = [];
    overlay = createOverlay(
      { ...noopCallbacks(), onRewind: (s) => rewinds.push(s), onForward: (s) => forwards.push(s) },
      { bottomPercent: 10, onBottomChange: () => {} },
    );
    buttons()[0].click();
    buttons()[1].click();
    expect(rewinds).toEqual([10, 5]);
    expect(forwards).toEqual([]);
  });

  it('早送りボタンのクリックで onForward が 5 / 10 で呼ばれ、巻き戻しは呼ばれない', () => {
    const rewinds: number[] = [];
    const forwards: number[] = [];
    overlay = createOverlay(
      { ...noopCallbacks(), onRewind: (s) => rewinds.push(s), onForward: (s) => forwards.push(s) },
      { bottomPercent: 10, onBottomChange: () => {} },
    );
    forwardButtons()[0].click();
    forwardButtons()[1].click();
    expect(forwards).toEqual([5, 10]);
    expect(rewinds).toEqual([]);
  });

  it('早送りボタンのクリックで開いている単語ポップアップを閉じる', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    overlay.openPopup(new DOMRect(0, 0, 10, 10), 'Hello');
    forwardButtons()[0].click();
    expect(shadow().querySelector('.popup')).toBeNull();
  });

  it('onRewind / onForward 未指定でもクリックで例外を出さない', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    expect(() => buttons()[0].click()).not.toThrow();
    expect(() => forwardButtons()[0].click()).not.toThrow();
  });

  it('字幕の直後に置かれ、字幕の子ではない（字幕が消えても残るため）', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    expect(bar()).not.toBeNull();
    const subtitle = shadow().querySelector<HTMLElement>('.subtitle')!;
    expect(subtitle.contains(bar())).toBe(false);
    expect(subtitle.nextElementSibling).toBe(bar());
  });

  it('最初の字幕が出るまでは隠れている（Prime のホームや詳細ページで出さない）', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    expect(bar().hidden).toBe(true);
  });

  it('renderLine で表示される', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    overlay.renderLine('Hello, world.', tokenizeLine('Hello, world.'), 0);
    expect(bar().hidden).toBe(false);
  });

  it('hidden のときは CSS で非表示になる（display: flex に負けない）', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    const css = shadow().querySelector('style')!.textContent ?? '';
    expect(css).toMatch(/\.rewind-bar\[hidden\]\s*\{\s*display:\s*none;?\s*\}/);
  });

  it('mousedown の既定動作を止め、クリックでフォーカスを取らない（Space で再度押されないため）', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    for (const btn of [...buttons(), ...forwardButtons()]) {
      const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      btn.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(true);
    }
  });

  it('クリックで開いている単語ポップアップを閉じてから onRewind を呼ぶ', () => {
    const rewinds: number[] = [];
    overlay = createOverlay(
      { ...noopCallbacks(), onRewind: (s) => rewinds.push(s) },
      { bottomPercent: 10, onBottomChange: () => {} },
    );
    overlay.openPopup(new DOMRect(0, 0, 10, 10), 'Hello');
    expect(shadow().querySelector('.popup')).not.toBeNull();
    buttons()[1].click();
    expect(shadow().querySelector('.popup')).toBeNull();
    expect(rewinds).toEqual([5]);
  });

  it('clearLine で字幕が隠れてもバーは表示されたまま', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    overlay.renderLine('Hello, world.', tokenizeLine('Hello, world.'), 0);
    overlay.clearLine();
    expect(shadow().querySelector<HTMLElement>('.subtitle')!.hidden).toBe(true);
    expect(bar().hidden).toBe(false);
  });

  it('字幕の縦位置を CSS 変数で受け取り、▲▼で字幕と一緒に動く', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    expect(bar().style.getPropertyValue('--sub-bottom')).toBe('10%');
    const up = shadow().querySelector<HTMLButtonElement>('.pos-btn')!; // 先頭は ▲
    up.click();
    expect(bar().style.getPropertyValue('--sub-bottom')).toBe('16%');
  });
});

describe('createOverlay — 読み込み中のスケルトン（結果と同じ場所・行数で先に場所を取る）', () => {
  let overlay: Overlay | null = null;

  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    overlay.renderLine('Hello world', tokenizeLine('Hello world'), 0);
  });

  afterEach(() => {
    overlay?.destroy();
    overlay = null;
  });

  const lines = (sel: string): number => shadow().querySelectorAll(`.popup ${sel} .skel-line`).length;

  it('開いた直後は品詞の訳と解説の場所にスケルトンを置く', () => {
    overlay!.openPopup(new DOMRect(500, 600, 60, 30), 'Hello');
    const senses = shadow().querySelector<HTMLElement>('.popup .senses')!;
    expect(senses.style.display).toBe('');
    // 品詞 2 つぶん（訳 1 行＋英語の定義 1 行）と、説明 4 行。
    expect(lines('.senses')).toBe(4);
    expect(shadow().querySelectorAll('.popup .senses .skel-line.skel-def')).toHaveLength(2);
    expect(lines('.body')).toBe(4);
  });

  it('単語のすぐ後に🔊・発音記号・Cambridge を並べ、意味はその下に置く', () => {
    overlay!.openPopup(new DOMRect(500, 600, 60, 30), 'Hello');
    const head = shadow().querySelector('.popup .head')!;
    expect([...head.children].map((el) => el.className)).toEqual(['sel-word', 'audio-btn', 'ipa', 'base', 'act-link']);
    const order = [...shadow().querySelector('.popup')!.children].map((el) => el.className);
    expect(order.indexOf('head')).toBeLessThan(order.indexOf('senses'));
    expect(order.indexOf('senses')).toBeLessThan(order.indexOf('body loading'));
  });

  it('英語の定義は日本語訳の下（同じ列）に出し、無い品詞では出さない', () => {
    overlay!.openPopup(new DOMRect(500, 600, 60, 30), 'run');
    overlay!.setPopupMeaning('説明。', [
      { pos: 'V[I/T]', gloss: '走る', definition: 'to move quickly on foot' },
      { pos: 'N[C]', gloss: '走ること' },
    ]);
    const cells = [...shadow().querySelectorAll('.popup .senses > *')].map((el) => [el.className, el.textContent]);
    expect(cells).toEqual([
      ['pos', 'V[I/T]'],
      ['sense-gloss', '走る'],
      ['sense-def', 'to move quickly on foot'],
      ['pos', 'N[C]'],
      ['sense-gloss', '走ること'],
    ]);
  });

  it('解説が届いたらスケルトンを結果に差し替える', () => {
    overlay!.openPopup(new DOMRect(500, 600, 60, 30), 'Hello');
    overlay!.setPopupMeaning('挨拶の言葉。', [{ pos: 'Int.', gloss: 'こんにちは' }]);
    expect(shadow().querySelectorAll('.popup .skel-line')).toHaveLength(0);
    expect(shadow().querySelector('.popup .body')!.textContent).toBe('挨拶の言葉。');
    expect(shadow().querySelector('.popup .senses .sense-gloss')!.textContent).toBe('こんにちは');
  });

  it('エラーのときは品詞の訳のスケルトンも消す', () => {
    overlay!.openPopup(new DOMRect(500, 600, 60, 30), 'Hello');
    overlay!.setPopupError('失敗しました');
    expect(shadow().querySelectorAll('.popup .skel-line')).toHaveLength(0);
    expect(shadow().querySelector<HTMLElement>('.popup .senses')!.style.display).toBe('none');
  });

  it('字幕一文の和訳も、結果と同じ並び（和訳ラベル→訳→解説）のスケルトンで待つ', () => {
    overlay!.openPopup(new DOMRect(500, 600, 60, 30), 'Hello');
    overlay!.setPopupSentence(null);
    expect(shadow().querySelector('.popup .sentence .s-label')!.textContent).toBe('和訳');
    expect(lines('.sentence .s-trans')).toBe(1);
    expect(lines('.sentence .s-expl')).toBe(4);
    overlay!.setPopupSentence({ ok: true, translation: 'こんにちは世界', explanation: '挨拶。' });
    expect(shadow().querySelectorAll('.popup .sentence .skel-line')).toHaveLength(0);
    expect(shadow().querySelector('.popup .sentence .s-trans')!.textContent).toBe('こんにちは世界');
  });
});

describe('createOverlay — エラー時の操作ボタン', () => {
  let overlay: Overlay | null = null;
  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    overlay.openPopup(new DOMRect(10, 10, 10, 10), 'word');
  });
  afterEach(() => { overlay?.destroy(); overlay = null; });
  it('上段のエラーにボタンを出し、押すと onClick を呼ぶ', () => {
    let clicked = 0;
    overlay!.setPopupError('ログインし直してください', { label: 'ブラウザでログイン', onClick: () => { clicked++; } });
    const btn = shadow().querySelector<HTMLButtonElement>('.body .popup-action')!;
    expect(btn.textContent).toBe('ブラウザでログイン');
    expect(btn.disabled).toBe(false);
    btn.click();
    expect(clicked).toBe(1);
    expect(shadow().querySelector('.body')!.textContent).toContain('ログインし直してください');
  });
  it('ページの合成クリックや、表示の更新で外れた古いボタンでは onClick を呼ばない', () => {
    let clicked = 0;
    overlay!.setPopupError('ログインし直してください', { label: 'ブラウザでログイン', onClick: () => { clicked++; } });
    const old = shadow().querySelector<HTMLButtonElement>('.body .popup-action')!;
    userClick.trusted = false;
    old.click();
    expect(clicked).toBe(0);
    userClick.trusted = true;
    overlay!.setPopupError('ログインし直してください', { label: 'ブラウザでログイン', onClick: () => { clicked++; } });
    expect(old.isConnected).toBe(false);
    old.click();
    expect(clicked).toBe(0);
  });
  it('onClick が無いボタンは押せない', () => {
    overlay!.setPopupError('x', { label: '待機中' });
    expect(shadow().querySelector<HTMLButtonElement>('.body .popup-action')!.disabled).toBe(true);
  });
  it('ボタン無しのエラーにはボタンを出さない', () => {
    overlay!.setPopupError('x');
    expect(shadow().querySelector('.popup-action')).toBeNull();
  });
  it('下段のエラーにもボタンを出せる', () => {
    overlay!.setPopupSentence({ ok: false, error: 'ログインし直してください', action: { label: 'ブラウザでログイン', onClick: () => {} } });
    expect(shadow().querySelector('.sentence .popup-action')!.textContent).toBe('ブラウザでログイン');
  });
});

describe('createOverlay — ポップアップの文章を範囲選択できる', () => {
  let overlay: Overlay | null = null;
  beforeEach(() => {
    document.body.replaceChildren();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });
  afterEach(() => {
    overlay?.destroy();
    overlay = null;
  });

  it('ポップアップは user-select: text で、ボタン類だけ選択対象から外す', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    const css = [...shadow().querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
    const popupRule = css.match(/\n\.popup \{[^}]*\}/)?.[0] ?? '';
    expect(popupRule).toMatch(/(^|[\s;])user-select: text;/);
    expect(css).toMatch(/\.popup \.close, \.popup button \{[^}]*user-select: none;/);
  });

  it('ポップアップ内のマウス操作は外側（プレイヤー）へ伝わらず、ポップアップも閉じない', () => {
    overlay = createOverlay(noopCallbacks(), { bottomPercent: 10, onBottomChange: () => {} });
    overlay.openPopup(new DOMRect(100, 100, 50, 20), 'staircase');
    overlay.setPopupMeaning('階段のこと。', []);
    const outside: string[] = [];
    for (const type of ['mousedown', 'pointerdown', 'click', 'dblclick', 'selectstart']) {
      document.body.addEventListener(type, () => outside.push(type));
    }
    const body = shadow().querySelector<HTMLElement>('.popup .body')!;
    body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
    body.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    body.dispatchEvent(new Event('selectstart', { bubbles: true, composed: true }));
    body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, composed: true }));
    body.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    body.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, composed: true }));
    expect(outside).toEqual([]);
    expect(shadow().querySelector('.popup')).not.toBeNull();
  });
});
