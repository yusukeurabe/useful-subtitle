import { NETFLIX_COMMAND_EVENT, type NetflixCommand } from '../shared/netflixCommand';
import { netflixVideoId } from '../content/site';

/**
 * Netflix のページ側（manifest の world: MAIN）で動く小さな橋渡し。chrome.* は使えない。
 * 拡張側から頼まれた再生・停止・シークを、Netflix 自身のプレイヤーに実行させる。
 */
interface NetflixPlayer {
  play(): void;
  pause(): void;
  /** ミリ秒。 */
  seek(ms: number): void;
  getMovieId?(): unknown;
}

interface VideoPlayerApi {
  getAllPlayerSessionIds(): string[];
  getVideoPlayerBySessionId(id: string): NetflixPlayer | null | undefined;
}

/** いま見ている作品のプレイヤー。予告や次の話のプレイヤーも並ぶことがあるので、URL の ID と合うものを優先する。 */
function findPlayer(): NetflixPlayer | null {
  // 公開された API ではないので、形が変わっていても例外にしない。
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const api = (window as any).netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer as VideoPlayerApi | undefined;
  if (!api) return null;
  const players = api.getAllPlayerSessionIds()
    .filter((id) => id.startsWith('watch'))
    .map((id) => api.getVideoPlayerBySessionId(id))
    .filter((p): p is NetflixPlayer => !!p);
  const current = netflixVideoId();
  return players.find((p) => String(p.getMovieId?.()) === current) ?? players[0] ?? null;
}

document.addEventListener(NETFLIX_COMMAND_EVENT, (e) => {
  try {
    const command = (e as CustomEvent<NetflixCommand>).detail;
    const player = findPlayer();
    if (!player) return;
    if (command.type === 'seek') {
      if (!Number.isFinite(command.seconds)) return;
      player.seek(Math.round(command.seconds * 1000));
    } else if (command.type === 'play') player.play();
    else player.pause();
    e.preventDefault();
  } catch (error) {
    console.warn('[Useful Subtitle] Netflix の再生操作に失敗しました', error);
  }
});
