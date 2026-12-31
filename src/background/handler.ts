import {
  buildTranslationPrompt,
  buildExplanationPrompt,
  COMMENTARY_RETRY_NOTE,
  buildSentenceMeaningPrompt,
  buildAskPrompt,
  plainAnswer,
  PLACEHOLDER_RETRY_NOTE,
} from '../shared/prompts';
import type { NativeParams, NativeContext } from './nativeClient';
import { makeCacheKey } from './cache';
import { AiError, type AnthropicParams } from './aiClient';
import { dictionaryHeadword, isSingleWord, inflectionBaseCandidates, verbBaseCandidates, type DefinitionGroup, type WordInfo } from '../shared/dictionary';
import { hasPlaceholderGloss, hasTranslationCommentary, parseExplanation, parseSentenceMeaning, stripVerbBaseLine, verbBaseLine } from '../shared/explanation';
import { applyGrammarCodes, hasUnresolvedNumber, numberDefinitions, resolveDefinitionRefs } from '../shared/definitionRefs';
import type {
  RequestMessage,
  ResponseMessage,
  WordInfoResponse,
  AudioResponse,
  Settings,
} from '../shared/types';

/** handleRequest が依存する外部境界（設定・キャッシュ・AI 呼び出し）。テストで差し替え可能。 */
export interface HandlerDeps {
  getSettings: () => Promise<Settings>;
  getCached: (key: string) => Promise<string | undefined>;
  setCached: (key: string, value: string) => Promise<void>;
  callAi: (params: AnthropicParams) => Promise<string>;
  callSubscription: (params: NativeParams, context: NativeContext) => Promise<string>;
  /** 単語の発音情報（IPA＋音源URL）と見出し語の品詞・定義を取得する（辞書）。 */
  getWordInfo: (word: string) => Promise<WordInfo>;
  /** 音源URLを offscreen で再生する。 */
  playOffscreenAudio: (url: string) => Promise<void>;
  /** Claude サブスク接続の再ログイン（公式 CLI の auth login）。 */
  loginSubscription: () => Promise<void>;
}

/** 辞書（品詞・定義）を待つ上限。辞書が遅いときは辞書なしで解説を進める（解説を止めない）。 */
const DICTIONARY_TIMEOUT_MS = 2500;

/**
 * 解説の前に、辞書に載っている見出し語の品詞と定義を引く。品詞は AI が文脈から辞書に無い品詞を
 * 作るのを防ぐため、定義は英語の意味を Cambridge の原文にするために使う。
 * 取得は発音表示と共有のキャッシュ・同時取得まとめを通るので、多くは既に取得中か取得済み。
 */
async function lookupDictionary(deps: HandlerDeps, word: string): Promise<WordInfo | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), DICTIONARY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([deps.getWordInfo(word), timeout]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** 品詞が動詞か（"adverb" は含めない）。 */
const isVerbPos = (pos: string): boolean => /\bverb\b/i.test(pos);

/** 原形を引き直す候補の数の上限（soiled → soil のように最初の候補で当たることが多い）。 */
const MAX_VERB_BASE_CANDIDATES = 3;

/**
 * soiled・tired のように活用形そのものが別の品詞の見出し語で、Cambridge が原形へ転送しない語の、
 * 原形の動詞の辞書。文脈で動詞として使われたときに原形の動詞として解説させるために使う。
 * 引いた語の辞書に動詞があるか、すでに原形のページへ転送されていれば引かない。
 */
async function lookupVerbBase(
  deps: HandlerDeps,
  word: string,
  dictionary: WordInfo,
): Promise<{ word: string; info: WordInfo } | undefined> {
  if (dictionary.headword || dictionary.pos?.some(isVerbPos)) return undefined;
  const candidates = verbBaseCandidates(word).slice(0, MAX_VERB_BASE_CANDIDATES);
  if (candidates.length === 0) return undefined;
  const found = await Promise.all(candidates.map((c) => lookupDictionary(deps, c)));
  for (let i = 0; i < candidates.length; i++) {
    const info = found[i];
    const base = info?.headword ?? candidates[i];
    if (info?.pos?.some(isVerbPos) && base !== word) return { word: base, info };
  }
  return undefined;
}

/**
 * AI が「原形:」の行に書いた語を、word の原形として使ってよいか。
 * went → go のような不規則な変化は綴りから確かめられないので、引いた語と違う1語なら受け入れる。
 * 辞書から原形の動詞（soil）が分かっている語は規則変化なので、それか規則変化の候補に限る。
 */
function isAcceptableBase(word: string, base: string, verbBase: string | undefined): boolean {
  if (!isSingleWord(base) || base === word) return false;
  return !verbBase || base === verbBase || inflectionBaseCandidates(word).includes(base);
}

/** 原形の動詞の定義だけを、品詞に原形を添えて取り出す（"verb (soil)"）。 */
function verbBaseDefinitions(base: { word: string; info: WordInfo }): DefinitionGroup[] {
  return (base.info.definitions ?? [])
    .filter((g) => isVerbPos(g.pos))
    .map((g) => ({ pos: `verb (${base.word})`, defs: g.defs }));
}

/**
 * 1単語の解説の応答が決めた形式（品詞行か「説明:」の行）になっているか。
 * AI が指示を満たせないと判断すると、形式を無視した断り文（"I'm sorry, but I can't follow the
 * output format …"）を返すことがある。それを意味として表示・保存しないために見る。
 */
function isWordExplanationFormatted(raw: string): boolean {
  // 「説明:」があっても、中身が出力の形式についての文だけ（読むと空）なら形式どおりとみなさない。
  const { senses, explanation } = parseExplanation(raw);
  return senses.length > 0 || (/^\s*説明\s*[:：]/m.test(raw) && explanation !== '');
}

/**
 * content script からのリクエストを処理して応答を返す。
 * 送信の同意確認 → APIキー確認 → （翻訳/解説は）キャッシュ確認 → AI 呼び出し → キャッシュ保存。
 */
export async function handleRequest(
  req: RequestMessage,
  deps: HandlerDeps,
  context: { tabId?: number; isCurrent?: () => boolean; canDispatchSubscription?: () => boolean; signal?: AbortSignal } = {},
): Promise<ResponseMessage | WordInfoResponse | AudioResponse> {
  // 同意前は、AI だけでなく辞書・発音音声のサービスにも何も送らない（Chrome ウェブストアの規約）。
  if (req.type === 'lookupWord' || req.type === 'playAudio') {
    const consented = await deps.getSettings().then((s) => s.dataConsent, () => false);
    if (!consented) {
      return req.type === 'lookupWord'
        ? { ok: true, kind: 'word', ipa: null, audioUrl: null }
        : { ok: true, kind: 'audio', played: false };
    }
  }
  // 辞書情報・音声再生は APIキー不要。先に分岐する。
  if (req.type === 'lookupWord') {
    if (!isSingleWord(req.text)) {
      return { ok: true, kind: 'word', ipa: null, audioUrl: null };
    }
    try {
      const info = await deps.getWordInfo(dictionaryHeadword(req.text));
      const res: WordInfoResponse = { ok: true, kind: 'word', ipa: info.ipa, audioUrl: info.audioUrl };
      if (info.headword) res.headword = info.headword;
      if (info.base) res.base = info.base;
      return res;
    } catch {
      return { ok: true, kind: 'word', ipa: null, audioUrl: null };
    }
  }
  if (req.type === 'playAudio') {
    if (!req.url) return { ok: true, kind: 'audio', played: false };
    try {
      await deps.playOffscreenAudio(req.url);
      return { ok: true, kind: 'audio', played: true };
    } catch {
      return { ok: true, kind: 'audio', played: false };
    }
  }

  try {
    const ensureCurrent = (): void => {
      if (context.isCurrent && !context.isCurrent()) throw new AiError('CANCELED', '設定またはページが変更されました。');
      if (context.signal?.aborted) throw new AiError('CANCELED', '読み込みを途中でやめました。');
    };
    const settings = await deps.getSettings();
    ensureCurrent();
    if (!settings.dataConsent) {
      throw new AiError('NO_CONSENT', '設定画面で「データの送信」に同意すると使えます。拡張機能のアイコンを押すと設定画面が開きます。');
    }
    if (req.type === 'translateLine' && !settings.dualSubtitle) {
      throw new AiError('CANCELED', '設定で AI の処理が無効になっています。');
    }
    if (settings.provider !== 'anthropic' && settings.provider !== 'claude-subscription') {
      throw new AiError('UNKNOWN', '設定画面で接続方式を選択してください。');
    }
    if (req.type === 'login') {
      if (settings.provider !== 'claude-subscription') {
        throw new AiError('UNKNOWN', 'ログインは Claude サブスク接続のときだけ使えます。');
      }
      await deps.loginSubscription();
      return { ok: true, text: 'OK' };
    }
    if (settings.provider === 'anthropic' && !settings.apiKey) {
      return {
        ok: false,
        code: 'NO_API_KEY',
        error: 'APIキーが未設定です。拡張機能の設定画面で入力してください。',
      };
    }

    const cancel = context.signal ? { signal: context.signal } : {};
    const call = (params: NativeParams): Promise<string> => {
      ensureCurrent();
      if (settings.provider === 'claude-subscription') {
        // Once started, a translation still belongs in its original history/cache entry.
        // Caption freshness only prevents obsolete work from entering the native queue.
        if (context.canDispatchSubscription && !context.canDispatchSubscription()) {
          throw new AiError('CANCELED', '新しい字幕に切り替わりました。');
        }
        return deps.callSubscription(params, { kind: req.type === 'translateLine' ? 'translation' : 'interactive', tabId: context.tabId, retry: req.type === 'ping', ...cancel });
      }
      return deps.callAi({ ...params, apiKey: settings.apiKey, ...cancel });
    };
    if (req.type === 'ping') {
      const text = await call({
        model: settings.model,
        system: 'Reply with the single word: OK',
        user: 'ping',
        maxTokens: 16,
      });
      ensureCurrent();
      return { ok: true, text };
    }

    // 質問は毎回その場で答えさせ、質問文も答えもブラウザに保存しない。
    if (req.type === 'askLine') {
      const { system, user } = buildAskPrompt(req, settings.explanationLanguage);
      const text = plainAnswer(await call({ model: settings.model, system, user }));
      ensureCurrent();
      return { ok: true, text };
    }

    const key = makeCacheKey(req, settings.model, settings.explanationLanguage, settings.provider);
    const cached = await deps.getCached(key);
    ensureCurrent();
    const needsDictionary = req.type === 'explainSelection' && isSingleWord(req.selection);
    // 以前の版は、角括弧の無い番号（「苦境・窮地 | 3」）を定義の原文に直さずに保存していた。
    // その応答だけは辞書を引いて番号を原文に直す（AI には聞き直さない）。
    const needsRepair = cached !== undefined && needsDictionary && hasUnresolvedNumber(cached);
    // 以前の版は、和訳の欄に説明が混ざった応答も保存していた。その応答だけは使わずに聞き直す。
    const hasCommentary = (raw: string): boolean => req.type === 'explainSentence' && hasTranslationCommentary(raw, req.text);
    const lacksTranslation = (raw: string): boolean => req.type === 'explainSentence' && !parseSentenceMeaning(raw, req.text).translation;
    if (cached !== undefined && !needsRepair && !hasCommentary(cached)) {
      return { ok: true, text: cached };
    }

    const dictionary = needsDictionary ? await lookupDictionary(deps, dictionaryHeadword(req.selection)) : undefined;
    ensureCurrent();
    const verbBase =
      req.type === 'explainSelection' && dictionary
        ? await lookupVerbBase(deps, dictionaryHeadword(req.selection), dictionary)
        : undefined;
    ensureCurrent();
    const candidates = numberDefinitions([
      ...(dictionary?.definitions ?? []),
      ...(verbBase ? verbBaseDefinitions(verbBase) : []),
    ]);
    if (cached !== undefined && needsRepair) {
      // 辞書から定義が取れなかったときは直さずに返す（番号は表示のときに除かれ、次に開いたときにまた直す）。
      if (candidates.length === 0) return { ok: true, text: cached };
      const repaired = resolveDefinitionRefs(cached, candidates);
      await deps.setCached(key, repaired);
      ensureCurrent();
      return { ok: true, text: repaired };
    }
    // 名詞・動詞の文法コードは、引いた語に動詞のコードが無ければ原形の動詞のものを使う。
    const grammar =
      verbBase?.info.grammar?.verb && !dictionary?.grammar?.verb
        ? { ...dictionary?.grammar, verb: verbBase.info.grammar.verb }
        : dictionary?.grammar;

    const prompt =
      req.type === 'translateLine'
        ? buildTranslationPrompt(req.text, req)
        : req.type === 'explainSentence'
          ? buildSentenceMeaningPrompt(req.text, settings.explanationLanguage, req)
          : buildExplanationPrompt(req.selection, req.context, settings.explanationLanguage, req, dictionary?.pos, candidates, verbBase?.word);

    const params = { model: settings.model, system: prompt.system, user: prompt.user };
    let raw = await call(params);
    ensureCurrent();
    // 1単語の解説で形式を無視した応答（断り文など）が返ったら1回だけ聞き直す。
    // それでも形式どおりでなければ、意味として表示も保存もせずエラーにする。
    if (needsDictionary && !isWordExplanationFormatted(raw)) {
      raw = await call(params);
      ensureCurrent();
      if (!isWordExplanationFormatted(raw)) {
        throw new AiError('UNKNOWN', 'AI が解説の形式で答えませんでした。もう一度クリックしてください。');
      }
    } else if (needsDictionary && hasPlaceholderGloss(raw)) {
      // 訳語の代わりに「該当なし」と書いた応答も、その点を伝えて1回だけ聞き直す。
      const retried = await call({ ...params, system: params.system + PLACEHOLDER_RETRY_NOTE });
      ensureCurrent();
      if (isWordExplanationFormatted(retried)) raw = retried;
    } else if (req.type === 'explainSentence' && hasCommentary(raw)) {
      // 和訳の欄に説明が混ざった応答も、その点を伝えて1回だけ聞き直す。
      const retried = await call({ ...params, system: params.system + COMMENTARY_RETRY_NOTE });
      ensureCurrent();
      if (parseSentenceMeaning(retried, req.text).translation) raw = retried;
    } else if (lacksTranslation(raw)) {
      // 説明だけで和訳の行が無い応答も1回だけ聞き直す。
      const retried = await call(params);
      ensureCurrent();
      if (!lacksTranslation(retried)) raw = retried;
    }
    // 聞き直しても残った「該当なし」の行と、和訳に混ざった説明は表示のときに除かれる。次に開いたときに聞き直せるよう保存しない。
    const incomplete = (needsDictionary && hasPlaceholderGloss(raw)) || hasCommentary(raw) || lacksTranslation(raw);
    // AI が選んだ定義の番号を Cambridge の原文に、名詞・動詞のコード（C/U・I/T）を Cambridge の
    // 文法コードに差し替えてから保存する（辞書に無ければそのまま）。
    // 「原形: go」の行は、原形とみなせるときだけ先頭に整えて残す（content が原形の音声とリンク先に使う）。
    const { text: body, verbBase: chosen } = stripVerbBaseLine(applyGrammarCodes(resolveDefinitionRefs(raw, candidates), grammar));
    const text =
      req.type === 'explainSelection' && chosen && isAcceptableBase(dictionaryHeadword(req.selection), chosen, verbBase?.word)
        ? `${verbBaseLine(chosen)}\n${body}`
        : body;
    // 1単語の解説で辞書が時間切れ・失敗（undefined）だったときは保存しない。一時的な遅さで
    // Cambridge の原文の無い応答が永続キャッシュに残り続けるのを防ぐ。Cambridge に載っていない
    // 単語は WordInfo が返る（undefined ではない）ので、従来どおり保存する。
    if (!incomplete && !(needsDictionary && dictionary === undefined)) {
      await deps.setCached(key, text);
    }
    ensureCurrent();
    return { ok: true, text };
  } catch (e) {
    if (e instanceof AiError) {
      return { ok: false, code: e.code, error: e.message };
    }
    return { ok: false, code: 'UNKNOWN', error: (e as Error)?.message ?? '不明なエラー' };
  }
}
