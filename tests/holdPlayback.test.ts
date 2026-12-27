// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTLE_MS, answerHoldQueries, holdPlaybackAfterUpdate, holdTab } from '../src/shared/holdPlayback';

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
