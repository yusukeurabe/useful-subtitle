import { pickCaptionLines } from './captionExtractor';
import {
  CAPTION_TEXT_SELECTORS,
  NETFLIX_CAPTION_LAYER_SELECTOR,
  NETFLIX_CAPTION_SELECTORS,
  PLAYER_CONTAINER_SELECTORS,
  YOUTUBE_CAPTION_LAYER_SELECTOR,
  YOUTUBE_CAPTION_SELECTORS,
} from '../shared/selectors';
import { extractContentId, readPrimeTitleLabel } from './contentIdentity';
import { findVideo } from './videoControl';
import { watchYouTubeCaptionTracks } from './youtubeCaptionTrack';
import { isNetflix, isNetflixAd, isYouTube, isYouTubeAd, netflixVideoId, youtubePlayer, youtubeVideoId } from './site';

export interface CaptionObserver {
  stop: () => void;
}

export interface CaptionContext {
  contentId: string;
  active: boolean;
  isAd: boolean;
  captionsOff: boolean;
  player: HTMLElement | null;
}

const YOUTUBE_CAPTION_TOGGLE = '.ytp-subtitles-button';
const PRIME_PLAYER = PLAYER_CONTAINER_SELECTORS.join(', ');
const PRIME_CAPTIONS_OFF = [
  'button[aria-label="Turn on subtitles" i]',
  'button[aria-label="Subtitles unavailable" i]',
  'button[aria-label="字幕をオンにする"]',
].join(', ');

/** 字幕とページ状態をフレーム単位で読み、同じ文字でも動画が変われば通知する。 */
export function startCaptionObserver(
  /**
   * `lines` は字幕要素ごとの文（`text` はそれをつないだもの）。履歴を台詞ごとの行に分けるのに使う。
   * `start` は字幕の頭の時刻（秒）。YouTube の自動字幕をかたまりにまとめたときだけ分かる。
   */
  onChange: (text: string | null, context: CaptionContext, lines: readonly string[], start?: number) => void,
  /**
   * Prime のプレイヤーに出た「番組名＋話」のラベルが変わったら呼ぶ（読めないときは呼ばない）。
   * ラベルはコントロールが出ている間しかページに無いので、字幕とは別に毎フレーム読む。
   */
  onTitleLabel?: (label: string) => void,
): CaptionObserver {
  const youtube = isYouTube();
  const netflix = isNetflix();
  let last: string | null = null;
  let lastStart: number | undefined;
  let lastLabel: string | null = null;
  let previous: CaptionContext | undefined;
  let frame: number | null = null;
  let navigating = false;
  let stopped = false;

  const read = (): void => {
    frame = null;
    if (stopped) return;
    if (!youtube && !netflix && onTitleLabel) {
      const label = readPrimeTitleLabel(document);
      if (label !== null && label !== lastLabel) {
        lastLabel = label;
        onTitleLabel(label);
      }
    }
    const player = youtube ? youtubePlayer() : null;
    const context: CaptionContext = {
      contentId: extractContentId(location.href),
      // Netflix のホームや作品紹介では予告にも字幕が出るので、再生ページだけを対象にする。
      active: netflix ? !!netflixVideoId() : !youtube || (!navigating && !!youtubeVideoId()),
      isAd: netflix ? isNetflixAd() : youtube && isYouTubeAd(player),
      captionsOff: youtube
        ? !!player?.querySelector(`${YOUTUBE_CAPTION_TOGGLE}[aria-pressed="false"]`)
        : [...document.querySelectorAll(PRIME_CAPTIONS_OFF)].some(button => button.closest(PRIME_PLAYER)),
      player,
    };
    const shownLines = context.active && !context.isAd && !context.captionsOff
      ? youtube
        ? pickCaptionLines(document, YOUTUBE_CAPTION_SELECTORS, { layerSelector: YOUTUBE_CAPTION_LAYER_SELECTOR })
        : netflix
          ? pickCaptionLines(document, NETFLIX_CAPTION_SELECTORS, { layerSelector: NETFLIX_CAPTION_LAYER_SELECTOR })
          : pickCaptionLines(document, CAPTION_TEXT_SELECTORS)
      : [];
    // 1語ずつ増える自動字幕は、いま話している語を含むかたまりに置き換える。
    const chunk = tracks?.find(shownLines.join(' '), findVideo()?.currentTime ?? NaN) ?? null;
    const lines = chunk ? [chunk.text] : shownLines;
    // 同じ文のかたまりが続いても、別の台詞として知らせる。
    const start = chunk?.start;
    const text = lines.join(' ') || null;
    if (text !== last || (start !== undefined && lastStart !== undefined && start !== lastStart) || !previous || Object.keys(context).some(
      (key) => context[key as keyof CaptionContext] !== previous![key as keyof CaptionContext],
    )) {
      last = text;
      lastStart = start;
      previous = context;
      onChange(text, context, lines, start);
    }
  };

  const schedule = (): void => {
    if (frame === null && !stopped) frame = requestAnimationFrame(read);
  };
  const tracks = youtube ? watchYouTubeCaptionTracks(schedule) : null;
  const startNavigation = (): void => { navigating = true; schedule(); };
  const finishNavigation = (): void => { navigating = false; schedule(); };
  const observer = new MutationObserver((records) => {
    if (records.some((record) => record.type !== 'attributes' || (
      record.target instanceof Element && (
        youtube
          ? record.target.id === 'movie_player' ||
            record.target.closest(`#movie_player :is(.ytp-caption-window-container, ${YOUTUBE_CAPTION_TOGGLE})`)
          : record.target.matches('button') && record.target.closest(PRIME_PLAYER)
      )
    ))) schedule();
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: youtube ? ['class', 'aria-pressed'] : ['aria-label'],
  });
  if (youtube) {
    document.addEventListener('yt-navigate-start', startNavigation);
    document.addEventListener('yt-navigate-finish', finishNavigation);
    window.addEventListener('popstate', finishNavigation);
  }
  schedule();

  return {
    stop: () => {
      stopped = true;
      observer.disconnect();
      tracks?.stop();
      if (frame !== null) cancelAnimationFrame(frame);
      document.removeEventListener('yt-navigate-start', startNavigation);
      document.removeEventListener('yt-navigate-finish', finishNavigation);
      window.removeEventListener('popstate', finishNavigation);
    },
  };
}
