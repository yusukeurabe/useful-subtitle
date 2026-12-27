// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startCaptionObserver, type CaptionObserver } from '../src/content/captionObserver';
import { chunkTrack } from '../src/content/youtubeChunks';

/** YouTube の自動字幕と同じ形の字幕データを作る。1行 = [開始ミリ秒, 語…]、語は400msごと。 */
function track(...lines: [number, string][]) {
  return {
    events: [
      { tStartMs: 0, dDurationMs: 600000, id: 1, wpWinPosId: 1 },
      ...lines.flatMap(([tStartMs, line]) => [
        { tStartMs, dDurationMs: 5000, wWinId: 1, segs: line.split(' ').map((w, i) => (i ? { utf8: ` ${w}`, tOffsetMs: i * 400 } : { utf8: w })) },
        { tStartMs: tStartMs + 3000, wWinId: 1, aAppend: 1, segs: [{ utf8: '\n' }] },
      ]),
    ],
  };
}
/** 1語ずつ話したときに、順に出るかたまり。 */
function play(data: ReturnType<typeof track>): string[] {
  const chunks = chunkTrack(data)!;
  const out: string[] = [];
  let shown = '';
  for (const event of data.events) {
    if (!('segs' in event)) continue;
    for (const seg of event.segs!) {
      if (seg.utf8 === '\n') continue;
      shown = `${shown} ${seg.utf8}`.slice(-70);
      const text = chunks.find(shown, (event.tStartMs + ((seg as { tOffsetMs?: number }).tOffsetMs ?? 0)) / 1000)!.text;
      if (out.at(-1) !== text) out.push(text);
    }
  }
  return out;
}

describe('chunkTrack', () => {
  const speech = track(
    [1000, 'so today we are going to talk'],
    [3800, 'about how the brain learns a new language'],
    [7000, 'and why most people give up too early'],
    [10200, 'before they see any results at all'],
  );

  it('shows whole phrases within the size limit and loses no words', () => {
    const chunks = play(speech);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(84);
    expect(chunks).toEqual([
      'so today we are going to talk about how the brain learns a new language',
      'and why most people give up too early before they see any results at all',
    ]);
  });

  it('breaks at sentence ends, long pauses and speaker changes', () => {
    expect(play(track(
      [0, 'I moved to New York when I was twenty two.'],
      [4400, 'Nobody told me how expensive it would be.'],
      [14000, 'anyway let us move on'],
      [16000, '>> sounds good to me'],
    ))).toEqual([
      'I moved to New York when I was twenty two.',
      'Nobody told me how expensive it would be.',
      'anyway let us move on',
      '>> sounds good to me',
    ]);
  });

  it('finds the chunk being spoken when the same phrase comes back', () => {
    const chunks = chunkTrack(track([0, 'thank you very much'], [6000, 'thank you very much']))!;
    expect(chunks.find('thank you', 0.5)!.start).toBe(0);
    expect(chunks.find('thank you', 6.5)!.start).toBe(6);
  });

  it('returns null when the shown caption is not from this track', () => {
    const chunks = chunkTrack(speech)!;
    expect(chunks.find('Welcome back, everybody', 3)).toBeNull();
    expect(chunks.find('so today we are', 200)).toBeNull();
    expect(chunks.find('♪', 3)).toBeNull();
  });

  it('keeps languages without spaces unspaced', () => {
    const data = { events: [{ tStartMs: 0, segs: [{ utf8: '今日は' }, { utf8: '言葉の', tOffsetMs: 400 }, { utf8: '話です', tOffsetMs: 800 }] }] };
    expect(chunkTrack(data)!.find('今日は言葉の', 0.5)!.text).toBe('今日は言葉の話です');
  });

  it('ignores captions that already come as blocks, and broken data', () => {
    expect(chunkTrack({ events: [{ tStartMs: 0, segs: [{ utf8: 'Hello there,\nfriend.' }] }] })).toBeNull();
    expect(chunkTrack(null)).toBeNull();
    expect(chunkTrack({ events: 'x' })).toBeNull();
  });
});

describe('YouTube auto captions on the page', () => {
  const data = track([1000, 'so today we are going to talk'], [3800, 'about how the brain learns a new language'], [9000, 'yeah'], [15000, 'yeah']);
  const first = 'so today we are going to talk about how the brain learns a new language';
  const url = 'https://www.youtube.com/api/timedtext?v=first&kind=asr&lang=en&pot=x&fmt=json3';
  let observer: CaptionObserver | undefined;
  let notify: (...names: string[]) => void;
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('location', new URL('https://www.youtube.com/watch?v=first'));
    document.body.innerHTML = '<div id="movie_player"><video class="html5-main-video"></video><div class="ytp-caption-window-container"><span class="ytp-caption-segment"></span></div></div>';
    vi.stubGlobal('PerformanceObserver', class {
      constructor(cb: (list: { getEntries: () => { name: string }[] }) => void) {
        notify = (...names) => cb({ getEntries: () => names.map((name) => ({ name })) });
      }
      observe() {}
      disconnect() {}
    });
    fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify(data)));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    observer?.stop();
    vi.unstubAllGlobals();
  });

  const settle = () => new Promise((r) => setTimeout(r, 50));
  const show = async (text: string, time: number): Promise<void> => {
    document.querySelector('video')!.currentTime = time;
    document.querySelector('.ytp-caption-segment')!.textContent = text;
    await settle();
  };

  it('replaces growing words with one whole chunk and reports where it starts', async () => {
    const change = vi.fn();
    observer = startCaptionObserver(change);
    notify(url);
    await settle();
    change.mockClear();
    await show('so', 1);
    await show('so today', 1.4);
    await show('so today we are going to talk about how', 4.2);
    expect(change.mock.calls.map(([text, , lines, start]) => [text, lines, start])).toEqual([[first, [first], 1]]);
    // The same word said again after the caption cleared is a new line.
    await show('yeah', 9);
    await show('', 13);
    await show('yeah', 15);
    expect(change.mock.calls.slice(1).map(([text, , , start]) => [text, start])).toEqual([['yeah', 9], [null, undefined], ['yeah', 15]]);
  });

  it('reads the data once even though its own request is also reported', async () => {
    observer = startCaptionObserver(vi.fn());
    notify(url, url.replace('&fmt=json3', '&fmt=srv3'));
    notify(url);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the live words when the data cannot be read or belongs to another caption or video', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    fetchMock.mockImplementation(async () => new Response(''));
    const change = vi.fn();
    observer = startCaptionObserver(change);
    notify(url, url.replace('kind=asr&', ''), `${url}&tlang=ja`, url.replace('v=first', 'v=other'));
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await show('so today', 1.4);
    expect(change.mock.calls.at(-1)?.[0]).toBe('so today');
    info.mockRestore();
  });
});
