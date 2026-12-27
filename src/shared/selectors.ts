/**
 * Prime Video 上の DOM セレクタ。Amazon のプレイヤー更新で変わり得るため、
 * 字幕テキストは優先順のフォールバック配列で持つ（先頭が確認済みの本命）。
 */
export const CAPTION_TEXT_SELECTORS: readonly string[] = [
  '.atvwebplayersdk-captions-text',
  '[class*="captions-text"]',
  '[class*="atvwebplayersdk-captions"] span',
];

export const VIDEO_SELECTOR = 'video';

/**
 * Prime の再生/一時停止トグルボタン候補（先頭から順に探す）。
 * 生の <video>.play() は Prime に握り潰されることがあるため、再生再開は
 * Prime 自身のこのボタンを押して状態機械ごと動かす。
 */
export const PLAYPAUSE_BUTTON_SELECTORS: readonly string[] = [
  '.atvwebplayersdk-playpause-button',
  '[class*="playpause"]',
  '[aria-label="再生"]',
  '[aria-label="Play"]',
];

/**
 * プレイヤー左上の番組名（「Lost」）と話（「S2 E4 Everybody Hates Hugo」）。シーズンページは
 * 全話で URL が同じなので、話の切り替えを見分ける手がかりにする。コントロールが出ている間しか無い。
 */
export const PRIME_TITLE_TEXT_SELECTOR = '.atvwebplayersdk-title-text';
export const PRIME_EPISODE_INFO_SELECTOR = '.atvwebplayersdk-episode-info';
/** 終盤に出る「次のエピソード」カード。中の番組名・話は次の話のものなので読まない。 */
export const PRIME_NEXT_UP_CARD_SELECTOR = '.atvwebplayersdk-nextupcard-wrapper';

/** カスタム字幕オーバーレイの取り付け先候補（先頭から順に探す）。 */
export const PLAYER_CONTAINER_SELECTORS: readonly string[] = [
  '.atvwebplayersdk-player-container',
  '.webPlayerSDKContainer',
  '#dv-web-player',
  '.dv-player-fullscreen',
];

/** YouTube の通常 watch プレイヤー内にある標準字幕だけを読む。 */
export const YOUTUBE_PLAYER_SELECTOR = '#movie_player';
export const YOUTUBE_CAPTION_SELECTORS: readonly string[] = [
  '#movie_player .ytp-caption-window-container .ytp-caption-segment',
];
/**
 * YouTube の字幕 1 枚分の描画層。装飾付き字幕では同じ字幕が影用・縁取り用の
 * 2 枚の層として重ねて描かれるため、層単位で重複を除いて読む。
 */
export const YOUTUBE_CAPTION_LAYER_SELECTOR = '.caption-window';
export const YOUTUBE_VIDEO_SELECTOR = '#movie_player video.html5-main-video';

/**
 * Netflix の文字の字幕。1 枚の字幕でも、画面の行ごとに別の要素で描かれることがある。要素の中の改行は <br>。
 * 画像で描かれる字幕（一部の言語）は文字を読めないので対象にせず、標準の表示のまま残す。
 */
export const NETFLIX_CAPTION_SELECTORS: readonly string[] = [
  '.player-timedtext .player-timedtext-text-container',
  '.player-timedtext-text-container',
];
export const NETFLIX_CAPTION_LAYER_SELECTOR = '.player-timedtext-text-container';
export const NETFLIX_VIDEO_SELECTOR = '.watch-video video';
/** 広告つきプランで、広告の再生中だけ出る表示。 */
export const NETFLIX_AD_SELECTOR = '[data-uia="ads-info-container"], [data-uia="ads-info-time"]';
