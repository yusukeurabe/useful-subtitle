import { youtubeVideoId } from './site';
import { chunkTrack, type CaptionChunk, type ChunkedTrack } from './youtubeChunks';

export interface YouTubeCaptionTracks {
  /** 画面の字幕に当たるかたまり。字幕が消えたときも shown を空にして呼ぶ。字幕データが無い・合わないときは null（画面の字幕をそのまま使う）。 */
  find(shown: string, videoTime: number): CaptionChunk | null;
  stop(): void;
}

/** 覚えておく字幕データの数。予告の再生などで読み込まれた分も並ぶ。 */
const MAX_TRACKS = 12;

interface Entry {
  videoId: string;
  requested: boolean;
  track: ChunkedTrack | null;
}

/** 自動字幕の字幕データの URL なら動画 ID を返す。自動翻訳された字幕は1語ずつ増えないので除く。 */
function autoCaptionVideoId(url: URL): string {
  return url.origin === location.origin && url.pathname === '/api/timedtext'
    && url.searchParams.get('kind') === 'asr' && !url.searchParams.get('tlang')
    ? url.searchParams.get('v') ?? ''
    : '';
}

/**
 * YouTube のプレイヤーが読み込んだ自動字幕のデータを、同じ URL からもう一度読んで使えるようにする。
 * URL にはプレイヤーが付けた確認用の値が要るため、自分で組み立てず、ブラウザの通信の記録から知る。
 * @param onReady 字幕データが使えるようになった（いま出ている字幕を読み直す合図）。
 */
export function watchYouTubeCaptionTracks(onReady: () => void): YouTubeCaptionTracks {
  // 後に読み込まれたものほど後ろ。
  const entries = new Map<string, Entry>();
  // 字幕が変わらない間は答えも変えない（シーク直後、古い字幕が残っている一瞬に崩れるのを防ぐ）。
  let last: { videoId: string; shown: string; chunk: CaptionChunk | null } | null = null;
  let stopped = false;

  const load = async (href: string, entry: Entry): Promise<void> => {
    entry.requested = true;
    try {
      const url = new URL(href);
      url.searchParams.set('fmt', 'json3');
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      entry.track = chunkTrack(await res.json());
    } catch (error) {
      // 画面の字幕をそのまま出すので、利用者の操作は要らない。失敗した URL は読み直さない。
      console.info('[Useful Subtitle] YouTube の字幕データを読めないため、1語ずつの表示にします', error);
    }
    if (stopped || !entry.track) return;
    last = null;
    onReady();
  };
  const loadCurrent = (videoId: string): void => {
    for (const [href, entry] of entries) {
      if (entry.videoId === videoId && !entry.requested) void load(href, entry);
    }
  };

  const observer = typeof PerformanceObserver === 'undefined' ? null : new PerformanceObserver((list) => {
    for (const { name } of list.getEntries()) {
      if (!name.includes('/api/timedtext')) continue;
      const url = new URL(name);
      const videoId = autoCaptionVideoId(url);
      // 自分で読み直した通信も記録に載るので、形式の指定の違いは無視して同じものとみなす。
      url.searchParams.set('fmt', 'json3');
      if (!videoId || entries.has(url.href)) continue;
      entries.set(url.href, { videoId, requested: false, track: null });
      if (entries.size > MAX_TRACKS) entries.delete(entries.keys().next().value!);
    }
    loadCurrent(youtubeVideoId());
  });
  observer?.observe({ type: 'resource', buffered: true });

  return {
    find(shown, videoTime) {
      const videoId = youtubeVideoId();
      if (last && last.videoId === videoId && last.shown === shown) return last.chunk;
      loadCurrent(videoId);
      let chunk: CaptionChunk | null = null;
      for (const entry of [...entries.values()].reverse()) {
        if (entry.videoId !== videoId || !entry.track) continue;
        chunk = entry.track.find(shown, videoTime);
        if (chunk) break;
      }
      last = { videoId, shown, chunk };
      return chunk;
    },
    stop() {
      stopped = true;
      observer?.disconnect();
    },
  };
}
