/**
 * Netflix の再生操作を、字幕の処理（拡張側）からページ側の netflixPage.ts へ頼むための取り決め。
 *
 * Netflix は <video> の currentTime を書き換えると再生エラーになるため、シークは Netflix 自身の
 * プレイヤーに頼む必要がある。そのプレイヤーはページ側の JavaScript からしか触れない。
 */
export const NETFLIX_COMMAND_EVENT = 'useful-subtitle-netflix-command';

export type NetflixCommand =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'seek'; seconds: number };

/** 操作を頼む。ページ側が実行できたら true（preventDefault が「実行した」の合図）。 */
export function sendNetflixCommand(command: NetflixCommand): boolean {
  return !document.dispatchEvent(new CustomEvent(NETFLIX_COMMAND_EVENT, { detail: command, cancelable: true }));
}
