// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startCaptionObserver, type CaptionObserver } from '../src/content/captionObserver';
import { extractContentId } from '../src/content/contentIdentity';
import { createOverlay, type Overlay } from '../src/content/overlay';
import { netflixVideoId } from '../src/content/site';
import { findVideo, forwardVideo, pauseVideo, resumeVideo, rewindVideo, seekVideo } from '../src/content/videoControl';
import '../src/netflixPage/index';

const go = (path: string): void => { vi.stubGlobal('location', new URL(`https://www.netflix.com${path}`)); };
const player = (id: number) => ({ play: vi.fn(), pause: vi.fn(), seek: vi.fn(), getMovieId: () => id });

function installNetflix(sessions: Record<string, ReturnType<typeof player>>): void {
  const videoPlayer = {
    getAllPlayerSessionIds: () => Object.keys(sessions),
    getVideoPlayerBySessionId: (id: string) => sessions[id],
  };
  vi.stubGlobal('netflix', { appContext: { state: { playerApp: { getAPI: () => ({ videoPlayer }) } } } });
}

let video: HTMLVideoElement;
let paused: boolean;
let position: number;
const setPosition = vi.fn();
let observer: CaptionObserver | undefined;
let overlay: Overlay | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  setPosition.mockClear();
  go('/watch/100?trackId=1');
  document.body.innerHTML = `<div class="watch-video"><video></video>
    <div class="player-timedtext"><div class="player-timedtext-text-container"><span>I was<br>traipsin' around</span></div></div></div>`;
  video = document.querySelector('video')!;
  paused = false;
  position = 60;
  Object.defineProperties(video, {
    paused: { configurable: true, get: () => paused },
    currentTime: { configurable: true, get: () => position, set: setPosition },
    duration: { configurable: true, value: 1200 },
  });
  video.play = vi.fn(async () => { paused = false; });
  video.pause = vi.fn(() => { paused = true; });
});
afterEach(() => {
  observer?.stop();
  overlay?.destroy();
  observer = undefined;
  overlay = undefined;
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const frame = async (): Promise<void> => {
  await Promise.resolve();
  await vi.advanceTimersByTimeAsync(20);
};

describe('Netflix の作品の見分け', () => {
  it('再生ページの ID だけを使い、クエリの違いでは変わらない', () => {
    expect(netflixVideoId('https://www.netflix.com/watch/81234567?t=30')).toBe('81234567');
    expect(netflixVideoId('https://www.netflix.com/jp-en/watch/81234567')).toBe('81234567');
    expect(netflixVideoId('https://www.netflix.com/browse?jbv=81234567')).toBe('');
    expect(netflixVideoId('https://www.netflix.com.evil.test/watch/1')).toBe('');
    expect(extractContentId('https://www.netflix.com/watch/81234567?t=30')).toBe('netflix:81234567');
    expect(extractContentId('https://www.netflix.com/title/81234567')).toBe('');
  });
});

describe('Netflix の字幕', () => {
  it('改行をまたいで 1 行にし、同じ文の重なりは 1 回だけ、別の場所の台詞は別の行として読む', async () => {
    const change = vi.fn();
    observer = startCaptionObserver(change);
    await frame();
    expect(change.mock.calls.at(-1)?.[0]).toBe("I was traipsin' around");

    document.querySelector('.player-timedtext')!.innerHTML = ['Hello', 'Hello', 'Bye']
      .map((t) => `<div class="player-timedtext-text-container"><span>${t}</span></div>`).join('');
    await frame();
    expect(change.mock.calls.at(-1)?.[2]).toEqual(['Hello', 'Bye']);
  });

  it('ホームの予告の字幕と、広告中の字幕は読まない', async () => {
    const change = vi.fn();
    observer = startCaptionObserver(change);
    await frame();
    document.querySelector('.watch-video')!.insertAdjacentHTML('beforeend', '<div data-uia="ads-info-container">Ad</div>');
    await frame();
    expect(change.mock.calls.at(-1)?.[0]).toBeNull();
    expect(change.mock.calls.at(-1)?.[1]).toMatchObject({ active: true, isAd: true });
    expect(findVideo()).toBeNull();
    document.querySelector('[data-uia]')!.remove();
    await frame();
    expect(change.mock.calls.at(-1)?.[0]).toBe("I was traipsin' around");
    go('/browse');
    document.body.append(document.createElement('p'));
    await frame();
    expect(change.mock.calls.at(-1)?.[0]).toBeNull();
    expect(change.mock.calls.at(-1)?.[1]).toMatchObject({ active: false, contentId: '' });
  });

  it('再生ページの間だけ字幕を取り付け、部品のクリックをプレイヤーへ伝えない', () => {
    overlay = createOverlay({ onLookup() {}, onPlayAudio() {}, onSeek() {} }, { bottomPercent: 10, onBottomChange() {} });
    const host = document.getElementById('useful-subtitle-overlay')!;
    const caption = document.querySelector('.player-timedtext-text-container')!;
    expect(getComputedStyle(caption).opacity).toBe('0');
    const clicked = vi.fn();
    document.body.addEventListener('click', clicked);
    host.shadowRoot!.querySelector('.play-toggle')!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    expect(clicked).not.toHaveBeenCalled();
    document.body.removeEventListener('click', clicked);

    go('/browse');
    overlay.syncMount();
    expect(host.isConnected).toBe(false);
    expect(getComputedStyle(caption).opacity).not.toBe('0');
    go('/watch/200');
    overlay.syncMount();
    expect(host.isConnected).toBe(true);
  });
});

describe('Netflix の再生操作', () => {
  it('URL の作品のプレイヤーへミリ秒でシークを頼み、currentTime は書き換えない', () => {
    const preview = player(100);
    const next = player(101);
    const current = player(100);
    installNetflix({ 'motion-billboard-1': preview, 'watch-next': next, 'watch-now': current });
    seekVideo(12.3456);
    expect(current.seek).toHaveBeenCalledWith(12346);
    expect(current.play).toHaveBeenCalled();
    expect(next.seek).not.toHaveBeenCalled();
    expect(preview.seek).not.toHaveBeenCalled();
    expect(setPosition).not.toHaveBeenCalled();
  });

  it('シークが終わる前に続けて押しても、1 回ぶんずつ動く', () => {
    const current = player(100);
    installNetflix({ 'watch-now': current });
    rewindVideo(5);
    rewindVideo(5);
    forwardVideo(10);
    expect(current.seek.mock.calls).toEqual([[55000], [50000], [60000]]);
    video.dispatchEvent(new Event('seeked'));
    position = 100;
    rewindVideo(5);
    expect(current.seek).toHaveBeenLastCalledWith(95000);
  });

  it('プレイヤーに接続できなければ、再生エラーになる currentTime の書き換えはしない', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    seekVideo(10);
    expect(setPosition).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('停止と再開は Netflix に頼み、効かなければ video を直接動かす', () => {
    const current = player(100);
    installNetflix({ 'watch-now': current });
    pauseVideo();
    expect(current.pause).toHaveBeenCalled();
    expect(paused).toBe(true);
    resumeVideo(video);
    expect(current.play).toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(video.play).toHaveBeenCalled();
    paused = true;
    vi.mocked(video.play).mockClear();
    resumeVideo(video)();
    vi.advanceTimersByTime(250);
    expect(video.play).not.toHaveBeenCalled();
  });
});
