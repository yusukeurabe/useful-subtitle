import { describe, expect, it, vi } from 'vitest';
import { checkSelfUpdate, type SelfUpdateDeps } from '../src/background/selfUpdate';
import { findNewBuild } from '../src/shared/diskVersion';
import { hasOpenPages } from '../src/shared/presence';

function harness(overrides: Partial<SelfUpdateDeps> = {}) {
  return {
    findNewBuild: vi.fn(async () => '0.26.0.2'),
    hasOpenPages: vi.fn(async () => false),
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
  it('画面が開いていなければ、試したことを覚えてから読み込み直す', async () => {
    const d = harness();
    await checkSelfUpdate(d);
    expect(d.setAttempt).toHaveBeenCalledWith('0.26.0.2');
    expect(d.reload).toHaveBeenCalledTimes(1);
  });
  it('動画ページか設定画面が開いている間は印だけ出して待つ', async () => {
    const d = harness({ hasOpenPages: async () => true });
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

describe('hasOpenPages', () => {
  it('使用中と答えるタブがあるときだけ true', async () => {
    const answers: Record<number, () => Promise<unknown>> = {
      1: async () => { throw new Error('Receiving end does not exist'); },
      2: async () => undefined,
      3: async () => ({ type: 'presence' }),
    };
    const sendMessage = (id: number) => answers[id]!();
    const query = vi.fn(async () => [{ id: 1 }, { id: 2 }, {}]);
    Object.assign(chrome, { tabs: { query, sendMessage } });
    expect(await hasOpenPages()).toBe(false);
    query.mockResolvedValue([{ id: 1 }, { id: 3 }]);
    expect(await hasOpenPages()).toBe(true);
  });
});
