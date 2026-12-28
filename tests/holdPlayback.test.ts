// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MARK_VALID_MS, SETTLE_MS, answerHoldQueries, answerMarkRequests, blockPlaybackIfMarked, holdPlaybackAfterUpdate, holdTab, markTabs } from '../src/shared/holdPlayback';

let video: HTMLVideoElement;
let paused: boolean;
const autoplay = (): void => { paused = false; video.dispatchEvent(new Event('play')); };
/** 利用者の操作（isTrusted）はテストから作れないので、本物の操作に見せかける。 */
const act = (type: string, props: object = {}): void => {
  const e = new Event(type, { bubbles: true });
  const trusted = new Proxy(e, { get: (t, k) => (k === 'isTrusted' ? true : Reflect.get({ ...props }, k) ?? Reflect.get(t, k)) });
  for (const l of listeners.filter((x) => x.type === type && !x.signal?.aborted)) l.fn(trusted);
};
let listeners: { type: string; fn: (e: Event) => void; signal?: AbortSignal }[];

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<video></video>';
  video = document.querySelector('video')!;
  paused = true;
  Object.defineProperty(video, 'paused', { get: () => paused });
  video.pause = vi.fn(() => { paused = true; });
  listeners = [];
  vi.spyOn(window, 'addEventListener').mockImplementation((type: string, fn: unknown, o?: unknown) => {
    listeners.push({ type, fn: fn as (e: Event) => void, signal: (o as AddEventListenerOptions).signal });
  });
});
afterEach(async () => {
  autoplay(); // 見張りが残っていれば、期限を動かして終わらせる
  await vi.advanceTimersByTimeAsync(SETTLE_MS);
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const reply = (fn: () => Promise<unknown>) => Object.assign(chrome.runtime, { sendMessage: vi.fn(fn) });

describe('holdPlaybackAfterUpdate', () => {
  it('更新で再読み込みしたページでは、サイトがやり直しても再生させない', async () => {
    reply(async () => ({ hold: true }));
    await holdPlaybackAfterUpdate();
    autoplay();
    expect(paused).toBe(true);
    await vi.advanceTimersByTimeAsync(SETTLE_MS - 1);
    autoplay();
    expect(paused).toBe(true);
  });
  it('返事を待つ間に始まった再生も止める', async () => {
    let answer!: (v: unknown) => void;
    reply(() => new Promise((r) => { answer = r; }));
    const done = holdPlaybackAfterUpdate();
    autoplay();
    expect(paused).toBe(false);
    answer({ hold: true });
    await done;
    expect(paused).toBe(true);
  });
  it.each([
    ['対象でないタブ', async () => ({ hold: false })],
    ['答える相手がいない', async () => { throw new Error('no receiver'); }],
    ['返事が空', async () => undefined],
  ])('普段の自動再生は止めない: %s', async (_name, fn) => {
    reply(fn);
    await holdPlaybackAfterUpdate();
    autoplay();
    expect(paused).toBe(false);
  });
  it.each([['pointerdown', {}], ['keydown', { key: ' ' }]])('利用者が操作した後の再生は止めない: %s', async (type, props) => {
    reply(async () => ({ hold: true }));
    await holdPlaybackAfterUpdate();
    autoplay();
    act(type, props);
    autoplay();
    expect(paused).toBe(false);
  });
  it('アプリやタブを切り替えるキーでは見張りをやめない', async () => {
    reply(async () => ({ hold: true }));
    await holdPlaybackAfterUpdate();
    act('keydown', { key: 'Meta', metaKey: true });
    autoplay();
    expect(paused).toBe(true);
  });
  it('止めてしばらく経てば、ページに届かない操作での再生も通す', async () => {
    reply(async () => ({ hold: true }));
    await holdPlaybackAfterUpdate();
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 10); // 再生が始まるまでは待ち続ける
    autoplay();
    expect(paused).toBe(true);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    autoplay();
    expect(paused).toBe(false);
  });
});

describe('answerHoldQueries', () => {
  it('覚えたタブにだけ、1回だけ止めるよう答える', () => {
    let listener!: (m: unknown, s: unknown, r: (v: unknown) => void) => void;
    Object.assign(chrome.runtime, { onMessage: { addListener: (fn: typeof listener) => { listener = fn; } } });
    answerHoldQueries();
    const ask = (id: number): unknown => {
      const respond = vi.fn();
      listener({ type: 'holdPlayback' }, { tab: { id } }, respond);
      return respond.mock.calls[0]![0];
    };
    holdTab(7);
    expect(ask(8)).toEqual({ hold: false });
    expect(ask(7)).toEqual({ hold: true });
    expect(ask(7)).toEqual({ hold: false }); // 次に自分で再読み込みしたとき
  });
});

describe('目印のあるページ', () => {
  const nativePlay = HTMLMediaElement.prototype.play;
  const realPlay = vi.fn(async () => { paused = false; });
  const mark = (): void => {
    let listener!: (m: unknown, s: unknown, r: (v: unknown) => void) => void;
    Object.assign(chrome.runtime, { onMessage: { addListener: (fn: typeof listener) => { listener = fn; } } });
    answerMarkRequests();
    listener({ type: 'markHoldPlayback' }, null, () => {});
  };
  beforeEach(() => { sessionStorage.clear(); realPlay.mockClear(); HTMLMediaElement.prototype.play = realPlay; });
  afterEach(() => { act('pointerdown'); HTMLMediaElement.prototype.play = nativePlay; });

  it('play() を断り、利用者が操作したら元に戻す', async () => {
    mark();
    blockPlaybackIfMarked();
    await expect(video.play()).rejects.toMatchObject({ name: 'NotAllowedError' });
    expect(realPlay).not.toHaveBeenCalled();
    act('pointerdown');
    await video.play();
    expect(paused).toBe(false);
    expect(HTMLMediaElement.prototype.play).toBe(realPlay);
  });
  it('autoplay 属性は、再生が始まる前に外す', () => {
    mark();
    blockPlaybackIfMarked();
    video.setAttribute('autoplay', '');
    video.dispatchEvent(new Event('loadstart'));
    expect(video.autoplay).toBe(false);
  });
  it('ページに付ける前の video の autoplay も断り、操作の後は通す', () => {
    mark();
    blockPlaybackIfMarked();
    const detached = document.createElement('video');
    detached.autoplay = true;
    expect(detached.autoplay).toBe(false);
    act('pointerdown');
    detached.autoplay = true;
    expect(detached.autoplay).toBe(true);
  });
  it('動画以外（単語の発音など）の再生は断らない', async () => {
    mark();
    blockPlaybackIfMarked();
    await document.createElement('audio').play();
    expect(realPlay).toHaveBeenCalledTimes(1);
  });
  it('裏のタブでは、表に出るまで見張りの期限を数えない', async () => {
    let hidden = true;
    const spy = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    mark();
    blockPlaybackIfMarked();
    await expect(video.play()).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 10);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await expect(video.play()).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    await video.play();
    expect(realPlay).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
  it('目印が無い・古いページには手を出さない', () => {
    blockPlaybackIfMarked();
    expect(HTMLMediaElement.prototype.play).toBe(realPlay);
    mark();
    vi.advanceTimersByTime(MARK_VALID_MS);
    blockPlaybackIfMarked();
    expect(HTMLMediaElement.prototype.play).toBe(realPlay);
  });
  it('目印は1回の再読み込みで消える', async () => {
    mark();
    reply(async () => ({ hold: true }));
    await holdPlaybackAfterUpdate();
    blockPlaybackIfMarked();
    expect(HTMLMediaElement.prototype.play).toBe(realPlay);
  });
  it('返事をしないタブがあっても、目印の依頼を待ち続けない', async () => {
    const sendMessage = vi.fn(() => new Promise(() => {}));
    Object.assign(chrome, { tabs: { sendMessage } });
    const done = markTabs([7]);
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    expect(sendMessage).toHaveBeenCalledWith(7, { type: 'markHoldPlayback' });
  });
});
