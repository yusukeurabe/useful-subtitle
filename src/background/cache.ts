import type {
  AiProvider,
  CaptionNeighbors,
  ExplainSelectionRequest,
  ExplainSentenceRequest,
  ExplanationLanguage,
  TranslateLineRequest,
} from '../shared/types';

/** 字幕に出にくい区切り文字（Unit Separator）。 */
const SEP = '␟';
const STORAGE_PREFIX = 'cache:';

/**
 * explainSelection プロンプトのバージョン。プロンプト形式を変更したら必ず上げる。
 * 過去キャッシュは別キーに移るので破棄され、新プロンプトで再生成される。
 * （古いエントリは storage に残るが orphan として無視される。）
 */
// v8: 名詞・動詞のコード（C/U・I/T）を Cambridge の文法コードに差し替えるようにした。
// v9: hull's などは見出し語（hull）で辞書を引き、その旨をプロンプトで伝えるようにした。
// v10: soiled など活用形が別品詞の見出し語の語は、原形の動詞（soil）の辞書も渡し、文脈で動詞なら動詞として書かせる。
// v11: 品詞コードの無い辞書の品詞（down の prefix など）をプロンプトに渡さない（渡すと AI が形式ごと断った）。
// v12: 最初の辞書に無い品詞の文法コードを後ろの辞書で補う（side が V[T] のまま保存されていた）。
// v13: 出力の形式についての文（「品詞行の形式に従い…出力します。」）と「…」だけの訳語を書かせない（head-on で表示された）。
// v14: 品詞行と違う品詞の定義を付けない（bust の動詞「失敗する」に名詞の a failure が付いて保存されていた）。
// v15: traipsin' など g を落とした形は -ing の形で辞書を引き、その旨をプロンプトで伝えるようにした。
// v16: 訳語の代わりに「該当なし」と書かせない（hamper が名詞の字幕で「V[T] 該当なし」だけが保存されていた）。
// v17: 変化形（went・children）なら原形を「原形: go」の行で書かせる（原形の音声とリンクを出すため）。
const EXPLANATION_PROMPT_VERSION = 'v17';

/**
 * explainSentence プロンプトのバージョン。v1 は前後の字幕を渡す前の形式（バージョン欄なし）。
 * 形式を変えたら上げる。
 */
// v3: 代名詞・多義語・口調を前後の字幕に合わせて訳させる。
// v4: 説明を先に書かせて訳を合わせ、話し手と聞き手を入れ替えない指示を加えた（訳だけ人称が逆のまま保存されていた）。
const SENTENCE_PROMPT_VERSION = 'v4';

/** translateLine プロンプトのバージョン。v1 は前後の字幕を渡さず一文だけで訳していた（バージョン欄なし）。 */
// v3: 話し手と聞き手を入れ替えない指示を加えた。
const TRANSLATION_PROMPT_VERSION = 'v3';

/** 前後の字幕の区切り（字幕に出にくい Record Separator）。 */
const LIST_SEP = '␞';

/** 前後の字幕をキーの2欄にする。同じ字幕でも前後が違えば解説が変わりうるので別エントリ。 */
function neighborParts(n: CaptionNeighbors): string[] {
  return [(n.before ?? []).join(LIST_SEP), (n.after ?? []).join(LIST_SEP)];
}

/**
 * リクエスト内容＋モデル＋（解説の）言語から決定的なキャッシュキーを作る。
 * モデルや言語が変わると別エントリになり、古い結果が混ざらない。
 */
export function makeCacheKey(
  req: TranslateLineRequest | ExplainSelectionRequest | ExplainSentenceRequest,
  model: string,
  language: ExplanationLanguage,
  provider: AiProvider = 'anthropic',
): string {
  if (req.type === 'translateLine') {
    return ['t', TRANSLATION_PROMPT_VERSION, provider, model, language, req.text, ...neighborParts(req)].join(SEP);
  }
  if (req.type === 'explainSentence') {
    return ['s', SENTENCE_PROMPT_VERSION, provider, model, language, req.text, ...neighborParts(req)].join(SEP);
  }
  return ['e', EXPLANATION_PROMPT_VERSION, provider, model, language, req.selection, req.context, ...neighborParts(req)].join(SEP);
}

/** Service Worker の生存中だけ有効な高速メモリ層。 */
const memory = new Map<string, string>();

/** メモリ → chrome.storage の順で参照。見つからなければ undefined。 */
export async function getCached(key: string): Promise<string | undefined> {
  const cached = memory.get(key);
  if (cached !== undefined) return cached;

  const storeKey = STORAGE_PREFIX + key;
  const got = await chrome.storage.local.get(storeKey);
  const value = got[storeKey];
  if (typeof value === 'string') {
    memory.set(key, value);
    return value;
  }
  return undefined;
}

/** メモリと chrome.storage の両方に保存する。 */
export async function setCached(key: string, value: string): Promise<void> {
  memory.set(key, value);
  await chrome.storage.local.set({ [STORAGE_PREFIX + key]: value });
}
