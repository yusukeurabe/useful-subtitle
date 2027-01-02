import {
  extractWordInfo,
  extractCambridgeWordInfo,
  cambridgeRedirectTarget,
  inflectionBaseCandidates,
  cambridgePageHasPhrase,
  cambridgePhrasePageTitle,
  isRelatedHeadword,
  isInflectionBase,
  cambridgePronouncedWord,
  breaksDoubling,
  CAMBRIDGE_BASE,
  type WordInfo,
} from '../shared/dictionary';

const DICT_API = 'https://api.dictionaryapi.dev/api/v2/entries/en/';
const EMPTY: WordInfo = { ipa: null, audioUrl: null };
const CACHE_LIMIT = 300;
/** 原形の発音が取れているとき、変化形の発音を予備APIに問い合わせて待つ上限。 */
const FORM_LOOKUP_MS = 1500;
// 発音記号が既存の取得先にない語の米国 IPA。
// 出典: https://www.collinsdictionary.com/dictionary/english/intraday
const IPA_FALLBACK = new Map([
  ['intraday', 'ˈɪntrəˌdeɪ'],
  ['intra-day', 'ˈɪntrəˌdeɪ'],
]);

type FetchFn = (url: string) => Promise<Response>;

export interface WordInfoOptions {
  /** Cambridge のページを取り直しても読めなかったとき、その理由を受け取る。 */
  onCambridgeFailure?: (reason: string) => void;
  /** 取り直すまでの待ち時間。 */
  retryDelayMs?: number;
}

/** ms 以内に届かなければ空の結果にする。 */
function within(info: Promise<WordInfo>, ms: number): Promise<WordInfo> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<WordInfo>((resolve) => {
    timer = setTimeout(() => resolve(EMPTY), ms);
  });
  return Promise.race([info, timeout]).finally(() => clearTimeout(timer));
}

type Page = { target: string; html: string };

/** 応答から失敗の理由を作る。cf-mitigated は、Cloudflare が自動アクセスの確認画面を返したときに付く。 */
function failureReason(res: Response): string {
  const mitigated = res.headers?.get('cf-mitigated');
  return `HTTP ${res.status}${mitigated ? `（自動アクセスの確認: ${mitigated}）` : ''}`;
}

/**
 * 単語の IPA＋音源 URL＋見出し語の品詞と定義を取得する関数を作る（fetch はテストで差し替え可能）。
 *
 * Cambridge を一次、dictionaryapi.dev を予備とし、IPA や音源が欠けていれば予備 API で補う。
 * 取得できた結果はメモリに覚え、同じ単語の再取得（数百KBの HTML）を省く。
 * ただし Cambridge を読めずに予備で代用した結果は覚えない（復旧しても予備の発音が残り続けるため）。
 */
export function createWordInfoFetcher(
  fetchFn: FetchFn,
  { onCambridgeFailure, retryDelayMs = 300 }: WordInfoOptions = {},
): (word: string) => Promise<WordInfo> {
  const cache = new Map<string, WordInfo>();

  /**
   * Cambridge のページを取る。転送されたら転送先の見出し語も返す（無ければ引いた語）。
   * 読めなければ1回だけ取り直し、それでも駄目なら onFail を呼ぶ。404（ページが無い）は失敗に数えない。
   * 429（回数の制限）は、続けて送らず失敗とする。
   */
  async function fetchCambridge(word: string, onFail: () => void): Promise<Page | null> {
    let reason = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      try {
        const res = await fetchFn(`${CAMBRIDGE_BASE}/dictionary/english/${encodeURIComponent(word)}`);
        if (res.ok) return { target: cambridgeRedirectTarget(res.url) ?? word, html: await res.text() };
        if (res.status === 404) return null;
        reason = failureReason(res);
        if (res.status === 429) break;
      } catch (e) {
        reason = `通信エラー: ${String(e)}`;
      }
    }
    onFail();
    onCambridgeFailure?.(reason);
    return null;
  }

  function fromPage(word: string, page: Page): WordInfo {
    const info = extractCambridgeWordInfo(page.html);
    if (page.target !== word) info.headword = page.target;
    // 音声が原形のもの（cats → cat、walked → walk）なら、原形の発音として分ける。
    const owner = info.ipa || info.audioUrl ? cambridgePronouncedWord(page.html) ?? page.target : null;
    if (!owner || !isInflectionBase(word, owner)) return info;
    return { ...info, ipa: null, audioUrl: null, base: { word: owner, ipa: info.ipa, audioUrl: info.audioUrl } };
  }

  /** 原形の候補を引き直す回数の上限（strips → strip のように最初の候補で当たることが多い）。 */
  const MAX_BASE_RETRIES = 3;

  /** 規則変化の語尾を外した原形のページを引き直す。accept が false を返すページは使わない。 */
  async function fetchBasePage(
    word: string,
    onFail: () => void,
    accept: (html: string) => boolean = () => true,
  ): Promise<Page | null> {
    for (const base of inflectionBaseCandidates(word).slice(0, MAX_BASE_RETRIES)) {
      const page = await fetchCambridge(base, onFail);
      if (!page || !isRelatedHeadword(word, page.target) || !accept(page.html)) continue;
      // scared から引いた scar のように、綴りが近いだけの別の語は飛ばす。
      if (breaksDoubling(word, page.target, extractCambridgeWordInfo(page.html).inflections)) continue;
      return page;
    }
    return null;
  }

  async function tryCambridge(word: string, onFail: () => void): Promise<WordInfo> {
    const page = await fetchCambridge(word, onFail);
    if (!page) return EMPTY;
    if (!isRelatedHeadword(word, page.target)) {
      // Cambridge は strips を median へ転送するなど、別の語のページへ飛ばすことがある。
      // その発音・定義は使わず、原形のページを引き直す。
      const base = await fetchBasePage(word, onFail);
      return base ? fromPage(word, base) : EMPTY;
    }
    const own = fromPage(word, page);
    const phrase = page.target === word ? cambridgePhrasePageTitle(word, page.html) : null;
    if (phrase === null) return own;
    // stacks のページは成句「the stacks」だけなので、品詞・定義・リンクは原形 stack のページに替える。
    // 発音は原形（stack）にせず、引いた語のもの（無ければ予備API）を使う。
    const base = await fetchBasePage(word, onFail, (html) => cambridgePageHasPhrase(html, phrase));
    return base ? { ...fromPage(word, base), ipa: own.ipa, audioUrl: own.audioUrl } : own;
  }

  async function tryDictionaryApi(word: string): Promise<WordInfo> {
    try {
      const res = await fetchFn(`${DICT_API}${encodeURIComponent(word)}`);
      if (!res.ok) return EMPTY;
      const json = (await res.json().catch(() => null)) as unknown;
      return extractWordInfo(json);
    } catch {
      return EMPTY;
    }
  }

  async function lookup(word: string, onFail: () => void): Promise<WordInfo> {
    const cam = await tryCambridge(word, onFail);
    if (cam.ipa && cam.audioUrl) return cam;
    const dict = cam.base ? await within(tryDictionaryApi(word), FORM_LOOKUP_MS) : await tryDictionaryApi(word);
    const info: WordInfo = { ipa: cam.ipa ?? dict.ipa, audioUrl: cam.audioUrl ?? dict.audioUrl };
    const pos = cam.pos ?? dict.pos;
    if (pos) info.pos = pos;
    // 定義の原文は Cambridge だけから取る（予備APIの定義は使わない）。
    if (cam.definitions) info.definitions = cam.definitions;
    if (cam.grammar) info.grammar = cam.grammar;
    if (cam.headword) info.headword = cam.headword;
    if (cam.base) info.base = cam.base;
    if (cam.inflections) info.inflections = cam.inflections;
    return info;
  }

  /** 取得中の単語。発音（lookupWord）と解説の品詞が同じ単語を同時に引くので、通信を1回にまとめる。 */
  const inFlight = new Map<string, Promise<WordInfo>>();

  async function load(word: string): Promise<WordInfo> {
    const hit = cache.get(word);
    if (hit) return hit;
    const pending = inFlight.get(word);
    if (pending) return pending;
    let failed = false;
    const request = lookup(word, () => { failed = true; }).then((info) => {
      // 何も取れなかった結果や、Cambridge を読めなかったときの結果は、一時的な失敗の可能性があるので覚えない。
      if (failed) return { ...info, cambridgeFailed: true };
      if (info.ipa || info.audioUrl || info.pos || info.definitions) {
        if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
        cache.set(word, info);
      }
      return info;
    }).finally(() => inFlight.delete(word));
    inFlight.set(word, request);
    return request;
  }

  return async (word: string): Promise<WordInfo> => {
    const info = await load(word);
    const result: WordInfo = { ipa: info.ipa ?? IPA_FALLBACK.get(word) ?? null, audioUrl: info.audioUrl };
    if (info.pos) result.pos = info.pos;
    if (info.definitions) result.definitions = info.definitions;
    if (info.grammar) result.grammar = info.grammar;
    if (info.headword) result.headword = info.headword;
    if (info.base) result.base = info.base;
    if (info.inflections) result.inflections = info.inflections;
    if (info.cambridgeFailed) result.cambridgeFailed = true;
    return result;
  };
}
