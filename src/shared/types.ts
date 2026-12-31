/** 解説の言語。MVP では 'ja'（日本語）を既定とする。 */
export type ExplanationLanguage = 'ja' | 'en' | 'both';

/** AI の接続方式。保存済み API 設定から自動では切り替えない。 */
export type AiProvider = 'anthropic' | 'claude-subscription';

/** ユーザー設定（chrome.storage.local に保存）。 */
export interface Settings {
  /** 字幕・語句を外部サービスへ送ることに、設定画面で同意したか。同意するまで外部へ何も送らない。 */
  dataConsent: boolean;
  apiKey: string;
  provider: AiProvider;
  model: string;
  explanationLanguage: ExplanationLanguage;
  /** 字幕一文の日本語訳を併記する（デュアル字幕）。 */
  dualSubtitle: boolean;
  /** 単語クリック時に動画を自動で一時停止する。 */
  autoPauseOnClick: boolean;
  /** 動画上の字幕・右側の字幕履歴にカーソルを乗せている間は動画を一時停止する。 */
  pauseOnSubtitleHover: boolean;
  /** 字幕の大小文字をローカルで自動整形する（簡易 truecasing）。 */
  truecaseSubtitle: boolean;
  /** カスタム字幕の画面下からの位置（％）。 */
  subtitleBottomPercent: number;
  /** 右側の字幕履歴パネルを表示する。 */
  showTranscriptPanel: boolean;
}

/** content script → service worker のリクエスト。 */
export interface TranslateLineRequest extends CaptionNeighbors {
  type: 'translateLine';
  text: string;
}
/**
 * 対象字幕の前後に出た字幕（古い順）。文やフレーズが字幕をまたいで切れているとき、
 * 意味を正しく判断するための参考として AI に渡す。無ければフィールドごと省く。
 */
export interface CaptionNeighbors {
  /** 対象の直前の字幕（古い順。最後の要素が対象のすぐ前）。 */
  before?: string[];
  /** 対象の直後の字幕（古い順。最初の要素が対象のすぐ後）。 */
  after?: string[];
}
export interface ExplainSelectionRequest extends CaptionNeighbors {
  type: 'explainSelection';
  selection: string;
  context: string;
}
/** 字幕一文まるごとの意味（和訳＋解説）を問う。履歴行ホバーで使う。 */
export interface ExplainSentenceRequest extends CaptionNeighbors {
  type: 'explainSentence';
  text: string;
  /** 途中でやめられるようにするための番号（任意）。cancelRequest で同じ番号を送ると取り消す。 */
  requestId?: string;
}
/** 質問欄での1往復（質問と答え）。続けて質問したときに文脈として渡す。 */
export interface AskTurn {
  question: string;
  answer: string;
}
/** 字幕の文章について、利用者が自由に書いた質問。 */
export interface AskLineRequest extends CaptionNeighbors {
  type: 'askLine';
  question: string;
  /** 質問の対象の字幕一文。 */
  text: string;
  /** 単語・フレーズの解説から質問したときの、その語句。 */
  selection?: string;
  /** 質問したときに画面に出ていた解説（「この説明の〜って何？」に答えるため）。 */
  explanation?: string;
  /** これまでの質問と答え（古い順）。 */
  history?: AskTurn[];
}
/** requestId を付けて送った要求を途中でやめる（字幕リストの行からカーソルが離れたとき）。応答は使わない。 */
export interface CancelRequestMessage {
  type: 'cancelRequest';
  requestId: string;
}
/** 設定画面の「接続テスト」で使う疎通確認。 */
export interface PingRequest {
  type: 'ping';
}
/** 解説ポップアップの「ブラウザでログイン」。Claude サブスク接続の再ログインを起動する。 */
export interface LoginRequest {
  type: 'login';
}
export interface LookupWordRequest {
  type: 'lookupWord';
  text: string;
}
export interface PlayAudioRequest {
  type: 'playAudio';
  url: string;
}
export type RequestMessage =
  | TranslateLineRequest
  | ExplainSelectionRequest
  | ExplainSentenceRequest
  | AskLineRequest
  | PingRequest
  | LookupWordRequest
  | PlayAudioRequest
  | LoginRequest;

/** service worker → content script のレスポンス。 */
export type ErrorCode =
  | 'NO_CONSENT'
  | 'NO_API_KEY'
  | 'AUTH'
  | 'RATE_LIMIT'
  | 'NETWORK'
  | 'CONTEXT_INVALIDATED'
  | 'NATIVE_SETUP'
  | 'TIMEOUT'
  | 'BUSY'
  | 'CANCELED'
  | 'UNKNOWN';

export interface SuccessResponse {
  ok: true;
  text: string;
}
export interface ErrorResponse {
  ok: false;
  code: ErrorCode;
  error: string;
}
export type ResponseMessage = SuccessResponse | ErrorResponse;

/** lookupWord の応答（APIキー不要）。発音記号と音源URL。 */
export interface WordInfoResponse {
  ok: true;
  kind: 'word';
  ipa: string | null;
  audioUrl: string | null;
  /** 引いた語と違う Cambridge の見出し語のページを使ったときの見出し語（strips → strip）。リンク先に使う。 */
  headword?: string;
  /** 引いた語が変化形で、Cambridge の音声が原形のものだったときの原形とその発音（cats → cat）。 */
  base?: { word: string; ipa: string | null; audioUrl: string | null };
}
/** playAudio の応答。played:true=offscreen でネイティブ音源を再生開始。 */
export interface AudioResponse {
  ok: true;
  kind: 'audio';
  played: boolean;
}
