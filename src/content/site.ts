import { NETFLIX_AD_SELECTOR, YOUTUBE_PLAYER_SELECTOR } from '../shared/selectors';

export function isYouTube(href = location.href): boolean {
  try {
    const { hostname } = new URL(href);
    return hostname === 'www.youtube.com' || hostname === 'youtube.com';
  } catch {
    return false;
  }
}

export function youtubeVideoId(href = location.href): string {
  const url = new URL(href);
  return isYouTube(href) && url.pathname === '/watch' ? url.searchParams.get('v') ?? '' : '';
}

export function youtubePlayer(): HTMLElement | null {
  return youtubeVideoId() ? document.querySelector<HTMLElement>(YOUTUBE_PLAYER_SELECTOR) : null;
}

export function isYouTubeAd(player = youtubePlayer()): boolean {
  return !!player?.matches('.ad-showing, .ad-interrupting');
}

export function isNetflix(href = location.href): boolean {
  try {
    return new URL(href).hostname === 'www.netflix.com';
  } catch {
    return false;
  }
}

/** Netflix の再生ページ（/watch/<数字>）の作品・話の ID。ホームや作品紹介では ''。 */
export function netflixVideoId(href = location.href): string {
  if (!isNetflix(href)) return '';
  return new URL(href).pathname.match(/^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/watch\/(\d+)/i)?.[1] ?? '';
}

/** Netflix の広告つきプランで広告を再生中か（広告の残り時間などの表示が見えているか）。 */
export function isNetflixAd(): boolean {
  return [...document.querySelectorAll(NETFLIX_AD_SELECTOR)].some((el) => el.checkVisibility?.() ?? true);
}

/**
 * Netflix の全画面では、拡張の部品がプレイヤーの中に入る。部品のクリックがプレイヤーへ伝わると
 * 再生/停止や全画面が切り替わるため、部品の外へ伝えない。document の capture で受ける処理には影響しない。
 */
export function shieldFromNetflixPlayer(host: HTMLElement): void {
  if (!isNetflix()) return;
  for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'wheel'] as const) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }
}
