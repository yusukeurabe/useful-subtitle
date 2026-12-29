import type { Overlay } from './overlay';
import { isSingleWord, type BaseWord } from '../shared/dictionary';
import { sendRequest } from '../shared/messages';

/** 🔊 が辞書取得の完了を待つ上限。これを超えたら TTS で読み上げる。 */
const AUDIO_WAIT_MS = 4000;

// いま開いている単語とその原形の辞書取得（単語 → 音源URLが決まる Promise）。別の単語を引いたら入れ替える。
const pendingLookups = new Map<string, Promise<string | null>>();

/**
 * 単語の辞書情報。headword は Cambridge で引いた見出し語が選択語と違うとき（strips → strip）だけ付く。
 * base は、選択語が変化形で Cambridge の音声が原形のものだったときの原形とその発音。
 */
export interface FetchedWordInfo {
  ipa: string | null;
  audioUrl: string | null;
  headword?: string;
  base?: BaseWord;
}

/**
 * 単語の辞書情報（IPA＋音源URL）を取得する。フレーズ・失敗時は {null,null}。
 * 進行中の取得として記録し、🔊 が取得完了前に押されても waitForAudioUrl で待てるようにする。
 */

export function fetchWordInfo(selection: string): Promise<FetchedWordInfo> {
  pendingLookups.clear();
  if (!isSingleWord(selection)) return Promise.resolve({ ipa: null, audioUrl: null });
  return lookup(selection);
}

/** AI の解説で分かった原形（went → go）の発音を取得する。選択語の取得の記録は残す。 */
export async function fetchBaseWord(word: string): Promise<BaseWord> {
  const { ipa, audioUrl } = await lookup(word);
  return { word, ipa, audioUrl };
}

function lookup(selection: string): Promise<FetchedWordInfo> {
  const info = sendRequest({ type: 'lookupWord', text: selection }).then(
    (r): FetchedWordInfo => {
      if (!(r.ok && r.kind === 'word')) return { ipa: null, audioUrl: null };
      const fetched: FetchedWordInfo = { ipa: r.ipa, audioUrl: r.audioUrl };
      if (r.headword) fetched.headword = r.headword;
      if (r.base) fetched.base = r.base;
      return fetched;
    },
    () => ({ ipa: null, audioUrl: null }),
  );
  pendingLookups.set(selection, info.then((i) => i.audioUrl));
  return info;
}

/**
 * 単語のとき辞書情報（IPA＋音源URL）を取得し、ポップアップに反映する。
 * フレーズ・取得失敗時は IPA なし／音源なしとして扱う（🔊 は TTS にフォールバック）。
 */
export async function loadWordInfo(overlay: Overlay, selection: string, popupToken: number): Promise<void> {
  if (!overlay.isPopupCurrent(popupToken)) return;
  const info = await fetchWordInfo(selection);
  if (!overlay.isPopupCurrent(popupToken)) return;
  overlay.setPopupWordInfo(info.ipa, info.audioUrl, info.headword, info.base);
}

/** AI の解説で分かった原形の発音を取得し、ポップアップの原形の欄に反映する。 */
export async function loadBaseWord(overlay: Overlay, word: string, popupToken: number): Promise<void> {
  const base = await fetchBaseWord(word);
  if (overlay.isPopupCurrent(popupToken)) overlay.setPopupBase(base);
}

/**
 * 同じ単語の辞書取得が進行中（または完了済み）なら、その音源URLを待って返す。
 * 取得完了前に 🔊 を押すと音源なし扱いで TTS になっていたのを防ぐ。
 * 別の単語・待ち時間超過のときは null。
 */
export function waitForAudioUrl(selection: string, timeoutMs = AUDIO_WAIT_MS): Promise<string | null> {
  const pending = pendingLookups.get(selection);
  if (!pending) return Promise.resolve(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  return Promise.race([pending, timeout]).finally(() => clearTimeout(timer));
}
