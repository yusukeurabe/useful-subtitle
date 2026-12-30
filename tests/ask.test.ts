// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAskBox, type AskResult } from '../src/content/askBox';
import { createOverlay, type Overlay, type OverlayCallbacks } from '../src/content/overlay';
import { createTranscriptPanel, type TranscriptPanel } from '../src/content/transcriptPanel';
import { tokenizeLine } from '../src/shared/tokenize';

const userClick = vi.hoisted(() => ({ trusted: true }));
vi.mock('../src/content/userClick', () => ({ isUserClick: () => userClick.trusted }));

const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const inputOf = (root: ParentNode): HTMLTextAreaElement => root.querySelector<HTMLTextAreaElement>('.ask-input')!;
const type = (root: ParentNode, text: string): void => {
  inputOf(root).value = text;
  inputOf(root).dispatchEvent(new Event('input'));
};
const enter = (root: ParentNode, init: KeyboardEventInit = {}): void => {
  inputOf(root).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true, ...init }));
};
const send = (root: ParentNode, text: string): void => { type(root, text); enter(root); };

beforeEach(() => {
  userClick.trusted = true;
  document.body.replaceChildren();
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
});

describe('createAskBox', () => {
  it('Enter で送って答えを出し、次の質問には前のやり取りを添える', async () => {
    const ask = vi.fn(async (): Promise<AskResult> => ({ ok: true, text: '答え' }));
    const { el } = createAskBox({ ask });
    send(el, ' 質問1 ');
    expect(el.querySelector('.ask-a')!.textContent).toBe('Thinking…');
    await flush();
    expect(el.querySelector('.ask-a')!.textContent).toBe('答え');
    send(el, '質問2');
    expect(ask.mock.calls).toEqual([['質問1', []], ['質問2', [{ question: '質問1', answer: '答え' }]]]);
  });

  it('変換を確定する Enter・Shift+Enter・空欄・回答待ちの間は送らない', async () => {
    const ask = vi.fn(() => new Promise<AskResult>(() => {}));
    const { el } = createAskBox({ ask });
    enter(el);
    type(el, 'かな');
    enter(el, { isComposing: true });
    enter(el, { shiftKey: true });
    expect(ask).not.toHaveBeenCalled();
    enter(el);
    send(el, '続き');
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('ページのスクリプトが作った操作では送らない', () => {
    const ask = vi.fn(async (): Promise<AskResult> => ({ ok: true, text: 'x' }));
    const { el } = createAskBox({ ask });
    userClick.trusted = false;
    send(el, 'q');
    el.querySelector<HTMLButtonElement>('.ask-send')!.click();
    expect(ask).not.toHaveBeenCalled();
  });

  it('キー入力をサイトのショートカットへ伝えない', () => {
    const { el } = createAskBox({ ask: async () => ({ ok: true, text: 'x' }) });
    document.body.append(el);
    const onKey = vi.fn();
    document.body.addEventListener('keydown', onKey);
    inputOf(el).dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(onKey).not.toHaveBeenCalled();
  });

  it('失敗したら質問を入力欄に戻し、送り直すと失敗の表示を片付ける', async () => {
    const ask = vi.fn<() => Promise<AskResult>>()
      .mockResolvedValueOnce({ ok: false, error: '上限です' })
      .mockResolvedValueOnce({ ok: true, text: '答え' });
    const { el } = createAskBox({ ask });
    send(el, 'q');
    await flush();
    expect(el.querySelector('.err')!.textContent).toBe('上限です');
    expect(inputOf(el).value).toBe('q');
    enter(el);
    await flush();
    expect([...el.querySelectorAll('.ask-a')].map((a) => a.textContent)).toEqual(['答え']);
  });

  it('ログイン切れなら、ログイン後に同じ質問を自動で送り直す', async () => {
    const ask = vi.fn<(q: string) => Promise<AskResult>>()
      .mockResolvedValueOnce({ ok: false, error: '要ログイン', login: true })
      .mockResolvedValueOnce({ ok: true, text: '答え' });
    const { el } = createAskBox({ ask, onLogin: async () => ({ ok: true }) });
    document.body.append(el);
    send(el, 'q');
    await flush();
    el.querySelector<HTMLButtonElement>('.ask-login')!.click();
    await flush();
    expect(ask.mock.calls.map((c) => c[0])).toEqual(['q', 'q']);
    expect(el.querySelector('.ask-a')!.textContent).toBe('答え');
  });
});

describe('動画上の字幕の質問欄', () => {
  let overlay: Overlay;
  const shadow = (): ShadowRoot => document.getElementById('useful-subtitle-overlay')!.shadowRoot!;
  const setup = (extra: Partial<OverlayCallbacks> = {}): void => {
    overlay = createOverlay(
      { onLookup: () => {}, onPlayAudio: () => {}, onSeek: () => {}, ...extra },
      { bottomPercent: 10, onBottomChange: () => {} },
    );
    overlay.renderLine('Break a leg!', tokenizeLine('Break a leg!'), 1);
  };
  afterEach(() => overlay.destroy());

  it('「Ask」ボタンで字幕一文への質問欄が開き、動画を止めて入力できる', async () => {
    const onAsk = vi.fn(async (): Promise<AskResult> => ({ ok: true, text: '答え' }));
    const onAskStart = vi.fn();
    setup({ onAsk, onAskStart });
    expect(overlay.pageUse()).toBeNull();
    shadow().querySelector<HTMLButtonElement>('.ask-btn')!.click();
    expect(overlay.pageUse()).toBe('reading');
    expect(shadow().querySelector('.ask-line')!.textContent).toBe('Break a leg!');
    expect(shadow().activeElement).toBe(inputOf(shadow()));
    expect(onAskStart).toHaveBeenCalled();
    send(shadow(), 'なぜ？');
    expect(overlay.pageUse()).toBe('asking');
    await flush();
    expect(overlay.pageUse()).toBe('asked');
    expect(onAsk).toHaveBeenCalledWith({ question: 'なぜ？', history: [], sentence: 'Break a leg!' });
    expect(shadow().querySelector('.ask-a')!.textContent).toBe('答え');
  });

  it('単語の解説からの質問には、語句と表示中の解説を添える', () => {
    const onAsk = vi.fn(async (): Promise<AskResult> => ({ ok: true, text: '答え' }));
    setup({ onAsk });
    overlay.openPopup(new DOMRect(0, 0, 1, 1), 'leg');
    overlay.setPopupSentence(null);
    overlay.setPopupMeaning('慣用句です', [{ pos: 'N[C]', gloss: '脚' }]);
    send(shadow(), 'q');
    expect(onAsk).toHaveBeenCalledWith({
      question: 'q', history: [], sentence: 'Break a leg!', selection: 'leg', explanation: 'N[C]\n脚\n慣用句です',
    });
  });

  it('書きかけの質問は、同じ字幕の描き直しと解説の到着では消えず、次の字幕で閉じる', () => {
    setup({ onAsk: async () => ({ ok: true, text: 'x' }) });
    overlay.openPopup(new DOMRect(0, 0, 1, 1), 'leg');
    type(shadow(), '書きかけ');
    overlay.setPopupMeaning('解説', []);
    overlay.renderLine('Break a leg!', tokenizeLine('Break a leg!'), 1);
    expect(inputOf(shadow()).value).toBe('書きかけ');
    overlay.renderLine('Next.', tokenizeLine('Next.'), 2);
    expect(shadow().querySelector('.popup')).toBeNull();
  });

  it('変換を取り消す Esc では閉じず、普通の Esc で閉じる', () => {
    setup({ onAsk: async () => ({ ok: true, text: 'x' }) });
    shadow().querySelector<HTMLButtonElement>('.ask-btn')!.click();
    const esc = (init: KeyboardEventInit): void => void inputOf(shadow())
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, ...init }));
    esc({ isComposing: true });
    expect(shadow().querySelector('.popup')).not.toBeNull();
    esc({});
    expect(shadow().querySelector('.popup')).toBeNull();
  });

  it('onAsk が無ければ、ボタンも質問欄も出さない', () => {
    setup();
    overlay.openPopup(new DOMRect(0, 0, 1, 1), 'leg');
    expect(shadow().querySelector('.ask-btn, .ask')).toBeNull();
  });
});

describe('字幕リストの質問欄', () => {
  let panel: TranscriptPanel;
  afterEach(() => { panel.destroy(); vi.useRealTimers(); });

  it('行の解説の下から質問でき、入力中はカーソルが外れても再生を再開しない', async () => {
    vi.useFakeTimers();
    const onAsk = vi.fn(async (): Promise<AskResult> => ({ ok: true, text: '答え' }));
    const onSeek = vi.fn();
    const onHoverEnd = vi.fn();
    const onAskStart = vi.fn();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    panel = createTranscriptPanel({
      onSeek, onAsk, onAskStart, onHoverEnd,
      onExplain: async () => ({ ok: true, translation: '訳', explanation: '解説' }),
    });
    panel.toggleOpen();
    panel.append({ id: 1, english: 'Hello there.', videoTime: 1 });
    panel.append({ id: 2, english: 'Bye.', videoTime: 2 });
    const root = document.getElementById('useful-subtitle-transcript')!.shadowRoot!;
    const row = root.querySelector('.row')!;
    row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(1000);

    const outer = root.querySelector('.host')!;
    outer.dispatchEvent(new MouseEvent('mouseenter'));
    inputOf(row).focus();
    expect(onAskStart).toHaveBeenCalled();
    inputOf(row).click();
    expect(onSeek).not.toHaveBeenCalled();
    outer.dispatchEvent(new MouseEvent('mouseleave'));
    expect(onHoverEnd).not.toHaveBeenCalled();
    type(row, '書きかけ');
    expect(panel.pageUse()).toBe('asking');
    send(row, 'q');
    await flush();
    expect(panel.pageUse()).toBe('asked');
    expect(onAsk).toHaveBeenCalledWith({
      question: 'q', history: [], sentence: 'Hello there.', explanation: '訳\n解説', neighbors: { after: ['Bye.'] },
    });
    expect(row.querySelector('.ask-a')!.textContent).toBe('答え');
    inputOf(row).blur();
    expect(onHoverEnd).toHaveBeenCalledWith({ resume: false });
  });

  describe('単語ポップアップ', () => {
    let resolveWord: (v: { ok: true; senses: { pos: string; gloss: string }[]; explanation: string }) => void;
    const onAsk = vi.fn(async (): Promise<AskResult> => ({ ok: true, text: '答え' }));
    const onHoverEnd = vi.fn();
    const root = (): ShadowRoot => document.getElementById('useful-subtitle-transcript')!.shadowRoot!;
    const popup = (): HTMLElement | null => root().querySelector('.hover-popup');
    const words = (): HTMLElement[] => [...root().querySelectorAll<HTMLElement>('.word')];
    const hover = async (el: HTMLElement): Promise<void> => {
      el.dispatchEvent(new MouseEvent('mouseenter'));
      await vi.advanceTimersByTimeAsync(1000);
    };
    const click = async (el: HTMLElement): Promise<void> => {
      el.click();
      await vi.advanceTimersByTimeAsync(0);
    };
    const leave = async (): Promise<void> => {
      root().querySelector('.row')!.dispatchEvent(new MouseEvent('mouseleave'));
      root().querySelector('.host')!.dispatchEvent(new MouseEvent('mouseleave'));
      await vi.advanceTimersByTimeAsync(500);
    };
    beforeEach(async () => {
      vi.useFakeTimers();
      vi.clearAllMocks();
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      panel = createTranscriptPanel({
        onSeek: () => {}, onWordClick: () => {}, onAsk, onHoverEnd,
        onExplainWord: () => new Promise((r) => { resolveWord = r; }),
      });
      panel.toggleOpen();
      panel.append({ id: 1, english: 'Hello there.', videoTime: 1 });
      root().querySelector('.host')!.dispatchEvent(new MouseEvent('mouseenter'));
      await click(words()[0]!);
    });

    it('書きかけは解説の到着でも消えず、語句と解説を添えて質問できる', async () => {
      expect(panel.pageUse()).toBe('reading');
      type(popup()!, '書きかけ');
      expect(panel.pageUse()).toBe('asking');
      resolveWord({ ok: true, senses: [{ pos: 'Int.', gloss: 'やあ' }], explanation: '挨拶' });
      await flush();
      expect(inputOf(popup()!).value).toBe('書きかけ');
      enter(popup()!);
      await flush();
      expect(onAsk).toHaveBeenCalledWith({
        question: '書きかけ', history: [], sentence: 'Hello there.', selection: 'Hello', explanation: 'Int. やあ\n挨拶', neighbors: {},
      });
      expect(popup()!.querySelector('.ask-a')!.textContent).toBe('答え');
      expect(panel.pageUse()).toBe('asked');
    });

    it('使っていなければ、これまでどおりカーソルが外れると閉じる', async () => {
      await leave();
      expect(popup()).toBeNull();
      expect(onHoverEnd).toHaveBeenCalledWith({ resume: true });
    });

    it('質問中はカーソルが外れても別の単語に乗せても残り、× で閉じて再開する', async () => {
      inputOf(popup()!).focus();
      type(popup()!, 'q');
      await hover(words()[1]!);
      expect(popup()!.querySelector('.hp-word-head')!.textContent).toBe('Hello');
      await leave();
      expect(popup()).not.toBeNull();
      expect(onHoverEnd).not.toHaveBeenCalled();
      popup()!.querySelector<HTMLButtonElement>('.hp-close')!.click();
      expect(popup()).toBeNull();
      expect(onHoverEnd.mock.calls).toEqual([[{ resume: true }]]);
    });

    it('質問中に外側を押すと閉じ、再開はしない。別の単語を押せばその解説を出す', async () => {
      type(popup()!, 'q');
      await leave();
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      expect(popup()).toBeNull();
      expect(onHoverEnd.mock.calls).toEqual([[{ resume: false }]]);
      await click(words()[0]!);
      type(popup()!, 'q');
      words()[1]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
      words()[1]!.click();
      await vi.advanceTimersByTimeAsync(1000);
      expect(popup()!.querySelector('.hp-word-head')!.textContent).toBe('there');
    });
  });
});
