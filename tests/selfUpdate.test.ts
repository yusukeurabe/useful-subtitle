// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkSelfUpdate, type SelfUpdateDeps } from '../src/background/selfUpdate';
import { findNewBuild } from '../src/shared/diskVersion';
import { IDLE_MS, PAGE_IDLE, READING_MS, SIGNAL_LIMIT_MS, SIGNAL_MS, answerPresence, findOpenPages, reloadStoppedTabs, type PageUse } from '../src/shared/presence';

function harness(overrides: Partial<SelfUpdateDeps> = {}) {
  return {
    findNewBuild: vi.fn(async () => '0.26.0.2'),
    findOpenPages: vi.fn(async () => ({ busy: false, idleTabs: [7] })),
    rememberTabs: vi.fn(async () => {}),
    showPending: vi.fn(async () => {}),
    getAttempt: vi.fn(async () => undefined),
    setAttempt: vi.fn(async () => {}),
    reload: vi.fn(),
    ...overrides,
  } satisfies SelfUpdateDeps;
}

describe('checkSelfUpdate', () => {
  it('新しいビルドが無ければ何もせず、印を消す', async () => {
    const d = harness({ findNewBuild: async () => null });
    await checkSelfUpdate(d);
    expect(d.reload).not.toHaveBeenCalled();
    expect(d.showPending).toHaveBeenCalledWith(null);
  });
  it('使用中のページが無ければ、試したことと再読み込みするタブを覚えてから読み込み直す', async () => {
    const d = harness();
    await checkSelfUpdate(d);
    expect(d.setAttempt).toHaveBeenCalledWith('0.26.0.2');
    expect(d.rememberTabs).toHaveBeenCalledWith([7]);
    expect(d.reload).toHaveBeenCalledTimes(1);
  });
  it('使用中のページがある間は印だけ出して待つ', async () => {
    const d = harness({ findOpenPages: async () => ({ busy: true, idleTabs: [7] }) });
    await checkSelfUpdate(d);
    expect(d.reload).not.toHaveBeenCalled();
    expect(d.setAttempt).not.toHaveBeenCalled();
    expect(d.showPending).toHaveBeenCalledWith('0.26.0.2');
  });
  it('一度試して切り替わらなかったバージョンは繰り返さない', async () => {
    const d = harness({ getAttempt: async () => '0.26.0.2' });
    await checkSelfUpdate(d);
    expect(d.reload).not.toHaveBeenCalled();
    expect(d.showPending).toHaveBeenCalledWith('0.26.0.2');
  });
});

describe('findNewBuild', () => {
  it.each([
    ['同じ版', async () => new Response('{"version":"1.0.0.1"}'), null],
    ['新しい版', async () => new Response('{"version":"1.0.0.2"}'), '1.0.0.2'],
    ['壊れた中身', async () => new Response('{"ver'), null],
    ['読めない', async () => { throw new Error('missing'); }, null],
  ])('%s', async (_name, fetcher, expected) => {
    Object.assign(chrome.runtime, { getURL: (p: string) => p, getManifest: () => ({ version: '1.0.0.1' }) });
    vi.stubGlobal('fetch', fetcher);
    expect(await findNewBuild()).toBe(expected);
    vi.unstubAllGlobals();
  });
});

describe('開いているページの確認', () => {
  const answers: Record<number, () => Promise<unknown>> = {
    1: async () => { throw new Error('Receiving end does not exist'); },
    2: async () => undefined,
    3: async () => ({ type: 'presence', idle: true }),
    4: async () => ({ type: 'presence', idle: false }),
    5: async () => ({ type: 'presence' }), // 前の版のページ
    6: () => new Promise(() => {}), // 休止中
  };
  const reload = vi.fn(async (_id: number) => {});
  const open = (...ids: number[]) => Object.assign(chrome, {
    tabs: { query: async () => ids.map((id) => ({ id })), sendMessage: (id: number) => answers[id]!(), reload },
  });
  beforeEach(() => { vi.useFakeTimers(); reload.mockClear(); });
  afterEach(() => { vi.useRealTimers(); });
  const find = async () => { const p = findOpenPages(); await vi.advanceTimersByTimeAsync(2000); return p; };

  it('相手がいないタブは数えず、休止中のタブは再生していないとみなす', async () => {
    open(1, 2, 3, 6);
    expect(await find()).toEqual({ busy: false, idleTabs: [3, 6] });
  });
  it.each([4, 5])('使用中・状態の分からないページがあれば busy（%i）', async (id) => {
    open(3, id);
    expect((await find()).busy).toBe(true);
  });
  it('新しい版が動いているタブは再読み込みしない', async () => {
    open();
    await reloadStoppedTabs([1, 4]);
    expect(reload.mock.calls).toEqual([[1]]);
  });
});

describe('answerPresence', () => {
  it('再生中は使用中。裏なら停止ですぐ、表なら再生も操作もない5秒で切り替えてよい。読んでいる間と質問中は待つ', () => {
    vi.useFakeTimers();
    let listener!: (m: unknown, s: unknown, r: (v: unknown) => void) => void;
    Object.assign(chrome.runtime, { onMessage: { addListener: (fn: typeof listener) => { listener = fn; } } });
    document.body.innerHTML = '<video></video>';
    let paused = false;
    let visibility = 'visible';
    Object.defineProperty(document.querySelector('video')!, 'paused', { get: () => paused });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    const idle = (): unknown => {
      const respond = vi.fn();
      listener({ type: 'presence' }, null, respond);
      return respond.mock.calls[0]![0].idle;
    };
    let use: PageUse = null;
    answerPresence(() => use);
    vi.advanceTimersByTime(IDLE_MS * 2);
    expect(idle()).toBe(false);
    visibility = 'hidden';
    expect(idle()).toBe(false); // 裏で再生中
    paused = true;
    expect(idle()).toBe(true);
    visibility = 'visible';
    document.querySelector('video')!.dispatchEvent(new Event('pause'));
    vi.advanceTimersByTime(IDLE_MS - 1);
    expect(idle()).toBe(false);
    document.dispatchEvent(new Event('pointermove'));
    vi.advanceTimersByTime(IDLE_MS - 1);
    expect(idle()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(idle()).toBe(true);
    use = 'reading'; // 解説を読んでいる
    expect(idle()).toBe(false);
    visibility = 'hidden';
    expect(idle()).toBe(true);
    use = 'asked'; // 答えは裏へ回っても残す
    expect(idle()).toBe(false);
    visibility = 'visible';
    vi.advanceTimersByTime(READING_MS);
    expect(idle()).toBe(true);
    use = 'asking'; // 書きかけ・答え待ちは時間で切らない
    vi.advanceTimersByTime(READING_MS * 10);
    expect(idle()).toBe(false);
    visibility = 'hidden';
    expect(idle()).toBe(false);
    vi.useRealTimers();
  });

  it('止めて操作をやめたページは10秒以内に確認を頼み、再生中・質問中・長い放置では頼まない', () => {
    vi.useFakeTimers();
    const sendMessage = vi.fn(async (_m: unknown) => undefined);
    Object.assign(chrome.runtime, { id: 'x', onMessage: { addListener: () => {} }, sendMessage });
    document.body.innerHTML = '<video></video>';
    let paused = false;
    Object.defineProperty(document.querySelector('video')!, 'paused', { get: () => paused });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    let use: PageUse = null;
    answerPresence(() => use);
    vi.advanceTimersByTime(IDLE_MS * 4);
    expect(sendMessage).not.toHaveBeenCalled(); // 再生中
    paused = true;
    use = 'asking';
    document.querySelector('video')!.dispatchEvent(new Event('pause'));
    vi.advanceTimersByTime(IDLE_MS * 4);
    expect(sendMessage).not.toHaveBeenCalled();
    use = null;
    document.dispatchEvent(new Event('pointermove'));
    vi.advanceTimersByTime(IDLE_MS - 1);
    expect(sendMessage).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SIGNAL_MS + 1);
    expect(sendMessage).toHaveBeenCalledWith({ type: PAGE_IDLE });
    vi.advanceTimersByTime(SIGNAL_LIMIT_MS);
    sendMessage.mockClear();
    vi.advanceTimersByTime(SIGNAL_MS * 10);
    expect(sendMessage).not.toHaveBeenCalled();
    Object.assign(chrome.runtime, { id: undefined }); // 切り離されたら止まる
    vi.advanceTimersByTime(SIGNAL_MS);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});
