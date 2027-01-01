import { dictionaryHeadword, isSingleWord, normalizeWord } from './dictionary';
import { restoreDroppedG } from './droppedG';
import type { AskLineRequest, CaptionNeighbors, ExplanationLanguage } from './types';
import type { NumberedDefinition } from './definitionRefs';

export interface PromptParts {
  system: string;
  user: string;
}

/** 訳語の代わりに「該当なし」と書いた応答を聞き直すとき、指示の末尾に足す注意。 */
export const PLACEHOLDER_RETRY_NOTE =
  '\n\n【重要】前回の応答は、日本語訳の欄に「該当なし」などと書いたため使えなかった。' +
  'すべての品詞行に実際の日本語の訳語を書き、文脈で使われている品詞の行を必ず含める。';

/** 誤った原形を書いた応答（bodegas → body）を聞き直すとき、指示の末尾に足す注意。 */
export function wrongBaseRetryNote(word: string, base: string): string {
  return (
    `\n\n【重要】前回の応答は、"${word}" の原形を "${base}" としたため使えなかった。"${base}" は "${word}" の原形ではない。` +
    `"${word}" の綴りをよく見て、その語自身の意味と原形を書く。`
  );
}

/** 「訳:」の行に和訳以外の文章が混ざった応答を聞き直すとき、指示の末尾に足す注意。 */
export const COMMENTARY_RETRY_NOTE =
  '\n\n【重要】前回の応答は、「訳:」の行に和訳以外の文章（字幕のつながりの説明や「〜という意味になります」など）が' +
  '混ざっていたため使えなかった。「訳:」の行には和訳の文だけを書き、説明はすべて「説明:」の行に書く。';

/** 文の「訳:」の行には和訳だけを書かせる指示（operatives の字幕で「前後の字幕とつなげると、「…」という意味になります。」と出た）。 */
const TRANSLATION_ONLY_RULE =
  '「訳:」の行は和訳の文だけにする。「前後の字幕とつなげると」「〜という意味になります」のような説明や注釈は書かず、' +
  '和訳全体をかぎ括弧で囲まない。文の途中で切れた字幕は、途中で切れた形のまま訳す' +
  '（良い例「訳: それらの捜査を行う工作員たちは」、悪い例「訳: 前後の字幕とつなげると、「それらの捜査を行う工作員たちは」という意味になります。」）。\n';

const LANGUAGE_LABEL: Record<ExplanationLanguage, string> = {
  ja: '日本語',
  en: 'English',
  both: '日本語と英語の両方',
};

/** 訳の行に添える英語の定義の書き方（単語・フレーズ共通）。解説の言語設定にかかわらず英語で書かせる。 */
const ENGLISH_DEFINITION_RULE =
  '英語の定義は、Cambridge など学習者向け英英辞典の定義文のような平易な英語で、' +
  '日本語訳と同じ意味を1つだけ、20語以内で書く（解説の言語設定にかかわらず英語）。\n';

/** 前後の字幕が1つでもあるか。無ければ従来どおり対象の字幕だけで問う。 */
function hasNeighbors(n: CaptionNeighbors | undefined): n is CaptionNeighbors {
  return Boolean(n && ((n.before?.length ?? 0) > 0 || (n.after?.length ?? 0) > 0));
}

/** 前後の字幕と対象の字幕を、出た順に1行ずつ並べる。 */
function formatCaptionSequence(target: string, n: CaptionNeighbors): string {
  return [
    ...(n.before ?? []).map((t) => `前の字幕: "${t}"`),
    `対象の字幕: "${target}"`,
    ...(n.after ?? []).map((t) => `次の字幕: "${t}"`),
  ].join('\n');
}

/** 字幕は文やフレーズの途中で切れることがある、という前提（前後の字幕を渡すときだけ付ける）。 */
const SPLIT_CAPTION_NOTE =
  '字幕は文やフレーズの途中で区切られ、次の字幕へ続くことがある。前後の字幕を参考として渡すので、' +
  '対象の字幕が前後の字幕と続いている場合は、つなげた文全体として意味を判断する。' +
  '前後の字幕が対象と関係なければ無視する。\n';

/** 和訳を文脈に合わせる指示（前後の字幕を渡すときだけ付ける）。 */
const CONTEXT_TRANSLATION_RULE =
  '訳す前に前後の字幕から場面と話の流れをつかみ、代名詞の指す人や物、省略された語、多義語・スラング・皮肉の意味、口調を' +
  '文脈に合わせて決める。前後の話と噛み合わない直訳はしない。文脈から決められないことは、勝手に補わない。\n';

/** 話し手と聞き手を取り違えさせない指示（前後の字幕の有無によらず付ける）。 */
const PERSON_RULE =
  'I・my・me は話し手、you・your は聞き手のこととして訳し、「私」と「あなた」を入れ替えない' +
  '（例: "Who was my husband to you?" は「あなたにとって、私の夫はどんな存在だったの？」）。自然なら省いてよい。\n';

/** 字幕一文を日本語に翻訳するためのプロンプト。 */
export function buildTranslationPrompt(line: string, neighbors?: CaptionNeighbors): PromptParts {
  const role = 'あなたはプロの字幕翻訳者です。英語の映像字幕を、自然で読みやすい日本語に翻訳します。';
  const only = '訳文のみを出力し、説明・引用符・余計な前置きは付けないでください。';
  if (hasNeighbors(neighbors)) {
    return {
      system:
        `${role}\n${CONTEXT_TRANSLATION_RULE}${PERSON_RULE}${SPLIT_CAPTION_NOTE}` +
        `訳すのは「対象の字幕」の部分だけで、前後の字幕の内容は訳文に含めない。${only}`,
      user: `${formatCaptionSequence(line, neighbors)}\n対象の字幕を日本語に訳してください。`,
    };
  }
  return { system: `${role}\n${PERSON_RULE}${only}`, user: `次の英語字幕を日本語に訳してください:\n${line}` };
}

/**
 * 字幕一文（context）の中の語句（selection）の意味を解説するためのプロンプト。
 * 1単語かフレーズかは isSingleWord でクライアント側が判定し、LLM には片方の
 * 形式しか提示しない。両方の例を見せると、慣用句に強い単語（例: gauntlet）で
 * LLM が文脈に引きずられて「訳:」フォーマット（=pos=null）を返し、ポップアップの
 * 品詞列が空になる事故が起きるため。
 */
export function buildExplanationPrompt(
  selection: string,
  context: string,
  language: ExplanationLanguage,
  neighbors?: CaptionNeighbors,
  dictionaryPos?: string[],
  definitionCandidates?: NumberedDefinition[],
  verbBase?: string,
  dictionaryBase?: string,
): PromptParts {
  const label = LANGUAGE_LABEL[language];
  const prompt = isSingleWord(selection)
    ? buildWordExplanationPrompt(selection, context, label, dictionaryPos, definitionCandidates, verbBase, dictionaryBase)
    : buildPhraseExplanationPrompt(selection, context, label);
  if (!hasNeighbors(neighbors)) return prompt;
  // 文やフレーズが字幕をまたいでいると、対象の字幕だけでは意味を取り違える
  // （例: "I'm gonna take" / "a rain check on that." の take）。前後の字幕を並べて渡す。
  const kind = isSingleWord(selection) ? '単語' : 'フレーズ';
  return {
    system:
      prompt.system +
      '\n\n' +
      SPLIT_CAPTION_NOTE +
      `選択した${kind}が、字幕をまたいで続く句動詞・イディオム・フレーズの一部なら、` +
      (kind === 'フレーズ' ? '訳はそのフレーズ全体を踏まえた文脈上の意味にし、' : '') +
      '説明行でそのフレーズ全体（前後の字幕の語句を含めて）と文脈での意味を補足する。',
    user:
      `${formatCaptionSequence(context, neighbors)}\n` +
      `対象の字幕の中の${kind} "${selection}" の意味を教えてください。`,
  };
}

/**
 * hull's・he'll のように語末に 's などが付いた語は、辞書を見出し語（hull・he）で引いている。
 * 品詞行は見出し語について書かせ、's などの働き（所有格・is/has の短縮など）は説明行に回す。
 */
function headwordRule(selection: string): string {
  const headword = dictionaryHeadword(selection);
  const word = normalizeWord(selection).replace(/’/g, "'");
  if (headword === word) return '';
  if (restoreDroppedG(word) === headword) {
    const extra = word.endsWith("'s") ? '付いている \'s の働きも文脈から判断して説明行で補足する。' : '';
    return (
      `選択した "${selection}" は "${headword}" の g を落とした、くだけた発音の綴り。` +
      `品詞行は "${headword}" について書き、g を落とした話し言葉の形であることを説明行で補足する。${extra}\n`
    );
  }
  return (
    `選択した "${selection}" は見出し語 "${headword}" に短縮や所有格が付いた形。` +
    `品詞行は見出し語 "${headword}" について書き、付いている部分の働き` +
    '（所有格の \'s、is・has・will・would などの短縮）は文脈から判断して説明行で補足する。\n'
  );
}

/**
 * soiled のように活用形そのものが形容詞などの見出し語だと、辞書の品詞はその形の品詞だけになり、
 * 文脈で明らかに動詞（soil の過去形）として使われていても形容詞として解説してしまう。
 * 原形の動詞が辞書にあるときは、文脈で動詞なら原形の動詞として書かせ、どちらで書いたかを
 * 「原形: soil」の行で返させる（拡張機能がリンク先を原形のページに切り替える）。
 */
function verbBaseRule(selection: string, verbBase: string | undefined): string {
  if (!verbBase) return '';
  return (
    `"${selection}" は動詞 "${verbBase}" の活用形（過去形・過去分詞・三人称単数現在・-ing 形）でもあり、` +
    `辞書の動詞 "${verbBase}" の品詞: verb\n` +
    `文脈で動詞として使われているときは、"${selection}" 自身の品詞の行は出さず、動詞 "${verbBase}" の品詞行だけを` +
    `V のコードで書く（日本語訳は "${verbBase}" の訳を原形の形で）。そのときは1行目に「原形: ${verbBase}」とだけ書き、` +
    `説明行で "${verbBase}" の何形か（過去形・過去分詞など）を補足する。` +
    `文脈で動詞として使われていなければ、"${selection}" 自身の品詞で書き、「原形:」の行は出さない。\n`
  );
}

/**
 * 変化形（went・children・bigger）なら原形を「原形: go」の行で返させる。拡張機能が原形の音声とリンクを出す。
 * left（左／leave の過去形）のように綴りだけでは決まらないので、文脈を読む AI に決めさせる。
 */
function baseFormRule(selection: string, verbBase: string | undefined, dictionaryBase?: string): string {
  if (verbBase) {
    return (
      `"${selection}" が文脈で名詞の複数形なら、品詞行の書き方は変えずに、` +
      '1行目に「原形: 」に続けて単数形の1語だけを書く。\n'
    );
  }
  return (
    `"${selection}" が文脈で、綴りの違う原形から変化した形（動詞の三人称単数現在・過去形・過去分詞・-ing 形、` +
    '名詞の複数形、形容詞・副詞の比較級・最上級）として使われているときは、' +
    '1行目に「原形: 」に続けて原形の1語だけを書く（went なら「原形: go」、children なら「原形: child」）。' +
    (dictionaryBase ? `辞書では "${selection}" の原形は "${dictionaryBase}"。` : '') +
    '品詞行の書き方は変えない。' +
    '変化形でない別の語として使われているとき（「左」の left、「眼鏡」の glasses、news、形容詞の interesting）や、' +
    'teacher・quickly のような派生語では「原形:」の行を出さない。\n'
  );
}

/**
 * 品詞は辞書に載っているものだけにさせる。AI は文脈に引っ張られ、"$30 trillion a year
 * incremental" の incremental（辞書では形容詞のみ）を名詞 N[C/U] として返した。
 * 辞書の品詞が取れたときはそれを渡し、取れないときも文脈から品詞を作らないよう指示する。
 */
/** 品詞コード（N・V・Adj. …）に当てはめられる辞書の品詞名。prefix・suffix・number などは当てはまらない。 */
const CODED_POS = /^(?:(?:plural |auxiliary |modal |phrasal )?(?:noun|verb)|adjective|adverb|preposition|conjunction|pronoun|(?:pre)?determiner|exclamation|interjection)$/i;

/**
 * 辞書の品詞のうち、品詞コードに当てはめられるものだけを残す（"preposition, adverb" は部分ごとに見る）。
 * down の辞書には prefix があり、コードの無い品詞まで「この品詞だけで書く」と渡すと、指示を満たせず
 * AI が形式ごと拒否して英語の断り文を返した（I can't follow the output format …）。
 */
export function codedPartsOfSpeech(pos: string): string | null {
  const parts = pos
    .split(/\s*,\s*/)
    .map((p) => p.trim())
    .filter((p) => CODED_POS.test(p));
  return parts.length > 0 ? parts.join(', ') : null;
}

function partOfSpeechRule(rawDictionaryPos: string[] | undefined, verbBase?: string): string {
  const dictionaryPos = [
    ...new Set((rawDictionaryPos ?? []).map(codedPartsOfSpeech).filter((p): p is string => p !== null)),
  ];
  const base =
    '品詞は英英辞典に見出し語として載っている品詞だけにする。' +
    '文脈で別の品詞のように使われていても、辞書に無い品詞の行は作らず、その使われ方は説明行で補足する。\n';
  if (!dictionaryPos || dictionaryPos.length === 0) return base;
  return (
    base +
    `辞書に載っている品詞: ${dictionaryPos.join(', ')}\n` +
    'この品詞だけで品詞行を書き（それぞれ対応する品詞コードにする）、これ以外の品詞の行は出さない' +
    (verbBase ? `（下の動詞 "${verbBase}" の行だけは例外）` : '') +
    '。\n'
  );
}

/**
 * 英語の定義を Cambridge の原文にするため、定義の候補を番号付きで渡し、番号だけを書かせる。
 * 番号はバックグラウンドで原文に差し替える（resolveDefinitionRefs）。候補が無ければ何も足さない。
 */
function definitionCandidatesRule(candidates: NumberedDefinition[] | undefined): string {
  // 品詞コードの無い品詞（prefix など）の定義は候補に出さない（番号は通し番号のまま）。
  const usable = (candidates ?? []).filter((c) => codedPartsOfSpeech(c.pos.replace(/\s*\(.*\)$/, '')) !== null);
  if (usable.length === 0) return '';
  return (
    'Cambridge 辞書の英語の定義の候補:\n' +
    usable.map((c) => `[${c.n}] (${c.pos}) ${c.text}`).join('\n') +
    '\n' +
    '英語の定義は、その品詞行の日本語訳と同じ意味の候補があれば、定義の文は書かずに番号だけを [番号] の形で書く' +
    '（1行に番号は1つだけ。複数の番号を並べない）。候補の番号の後ろの括弧がその定義の品詞。品詞行と違う品詞の候補は、訳語と意味が近くても絶対に選ばない' +
    '（動詞の行に名詞の定義の番号を書かない）。' +
    '同じ品詞に合う候補が無いときだけ、その品詞の定義として、上の英語の定義の書き方（平易な英語・20語以内）で自分で英語の定義を書く。' +
    '縦棒の後ろには番号か英語の定義だけを書き、「候補[3]を用いる」のような断り書きや日本語は書かない。' +
    '説明行では候補の番号に触れない。\n'
  );
}

/**
 * 単語の解説の出力例。候補を渡すときは番号の形の例にする（定義を書き出す例のままだと、
 * 番号を書けという指示と食い違い、AI が定義を書き出してしまう）。
 */
function wordOutputExample(candidates: NumberedDefinition[] | undefined): string {
  if (candidates && candidates.length > 0) {
    return 'V[I/T]: 走る・運営する | [1]\n' + 'N[C]: 走り・走ること | [9]\n' + '説明: 文脈ではこう。';
  }
  return (
    'V[I/T]: 走る・運営する | to move your legs faster than when walking\n' +
    'N[C]: 走り・走ること | an act of running\n' +
    '説明: 文脈ではこう。'
  );
}

function buildWordExplanationPrompt(
  selection: string,
  context: string,
  label: string,
  dictionaryPos?: string[],
  definitionCandidates?: NumberedDefinition[],
  verbBase?: string,
  dictionaryBase?: string,
): PromptParts {
  return {
    system:
      'あなたは日本語話者の英語学習を助けるチューターです。' +
      '次の形式で出力してください（前置き・引用符・装飾は付けない）。\n' +
      '品詞や定義の候補をどう選んだかなど、考えた過程は一切出力しない。' +
      '出力の形式や手順についての文（「〜の形式に従って出力します」など）も書かない。' +
      '日本語訳を「…」などで省略しない。' +
      '日本語訳には、必ずその品詞での実際の訳語を書く。文脈で使われていない品詞でも「該当なし」「N/A」などとは書かず、辞書にある意味を訳す。' +
      '文脈で使われている品詞の行は必ず出す。\n' +
      '1行目から品詞行を書き（下の「原形:」の行を書くときはその次の行から）、品詞行と説明行以外は出さない。\n' +
      '\n' +
      '選択は1単語です。文脈中で慣用句や句動詞の一部として使われていても、' +
      '単語そのものとしての品詞ごとに1行、必ず「品詞コード: 日本語訳 | 英語の定義」の形' +
      '（品詞コードの後は半角コロン、日本語訳と英語の定義の間は半角の縦棒 | で区切る）で出力する。\n' +
      '日本語訳は最大3つ、中黒(・)区切り、文脈に依存しない代表訳にする。\n' +
      ENGLISH_DEFINITION_RULE +
      '品詞コードは次から1つ選ぶ（コードだけを出力し、括弧書きの日本語名は付けない）:\n' +
      '  N[C] N[U] N[C/U] V[I] V[T] V[I/T] Adj. Adv. Pron. Prep. Conj. Det. Int.\n' +
      headwordRule(selection) +
      partOfSpeechRule(dictionaryPos, verbBase) +
      verbBaseRule(selection, verbBase) +
      baseFormRule(selection, verbBase, dictionaryBase) +
      definitionCandidatesRule(definitionCandidates) +
      '\n' +
      `【最後に必ず1行】「説明: ${label}で、文脈に沿った意味を簡潔に（2〜4文）」。` +
      '文脈で慣用句・句動詞・スラングとして使われていれば、その意味は説明行で補足する。\n' +
      '\n' +
      '出力例:\n' +
      wordOutputExample(definitionCandidates),
    user: `文: "${context}"\nこの文の中の単語 "${selection}" の意味を教えてください。`,
  };
}

function buildPhraseExplanationPrompt(
  selection: string,
  context: string,
  label: string,
): PromptParts {
  return {
    system:
      'あなたは日本語話者の英語学習を助けるチューターです。' +
      '次の形式で出力してください（前置き・引用符・装飾は付けない）。\n' +
      '\n' +
      '選択はフレーズ・イディオムです。「訳: 簡潔な日本語訳 | 英語の定義」を1行だけ出力する' +
      '（日本語訳と英語の定義の間は半角の縦棒 | で区切る）。\n' +
      ENGLISH_DEFINITION_RULE +
      '\n' +
      `【最後に必ず1行】「説明: ${label}で、文脈に沿った意味を簡潔に（2〜4文）」。` +
      'イディオム・句動詞・スラングならその点も補足する。\n' +
      '\n' +
      '出力例:\n' +
      '訳: 幸運を祈る | used to wish someone good luck, especially before a performance\n' +
      '説明: 舞台前のイディオム。',
    user: `文: "${context}"\nこの文の中のフレーズ "${selection}" の意味を教えてください。`,
  };
}

/**
 * 字幕一文（sentence）まるごとの意味を解説するためのプロンプト。
 * 訳は全文の自然な和訳、説明はイディオム・句動詞・文法・ニュアンスを補足する。
 * 説明を先に書かせる。訳を先に書かせると、分析する前に一発で訳すので、説明は正しいのに訳だけ間違うことがある
 * （"Who was my husband to you?" の訳だけ「私にとって、あなたの夫は」と人称が逆になった）。画面では訳を上に出す。
 */
export function buildSentenceMeaningPrompt(
  sentence: string,
  language: ExplanationLanguage,
  neighbors?: CaptionNeighbors,
): PromptParts {
  const label = LANGUAGE_LABEL[language];
  const format =
    '次の厳密な2行形式で、必ず「説明:」「訳:」の順に両方を出力してください（前置き・引用符・装飾は付けない）。\n';
  const matching = '訳は、先に書いた説明の内容と必ず一致させる。\n';
  if (hasNeighbors(neighbors)) {
    // 訳は対象の字幕の部分だけ（前後の字幕の内容は含めない）。ただし意味は前後を踏まえて決め、
    // 字幕をまたぐ文・フレーズのつながりは説明で補足する。
    return {
      system:
        'あなたは日本語話者の英語学習を助けるチューターです。' +
        `対象の字幕について、${format}` +
        `説明: ${label}で、文に含まれるイディオム・句動詞・文法・ニュアンスを簡潔に（2〜4文）。` +
        '文やフレーズが前後の字幕にまたがっている場合は、どの語句と続いて全体でどういう意味になるかも補足する。\n' +
        '訳: 対象の字幕の部分だけを、前後の字幕を踏まえた正しい意味で自然な日本語に訳す。' +
        '前後の字幕の内容は訳に含めない。\n' +
        '\n' +
        matching +
        CONTEXT_TRANSLATION_RULE +
        PERSON_RULE +
        TRANSLATION_ONLY_RULE +
        SPLIT_CAPTION_NOTE,
      user: `${formatCaptionSequence(sentence, neighbors)}\n対象の字幕の意味を教えてください。`,
    };
  }
  return {
    system:
      'あなたは日本語話者の英語学習を助けるチューターです。' +
      `字幕の一文について、${format}` +
      `説明: ${label}で、文に含まれるイディオム・句動詞・文法・ニュアンスを簡潔に（2〜4文）。\n` +
      '訳: 文全体の自然な日本語訳を1文で。語句に分割せず全文を訳す。\n' +
      '\n' +
      matching +
      PERSON_RULE +
      TRANSLATION_ONLY_RULE,
    user: `次の英文の意味を教えてください:\n"${sentence}"`,
  };
}

/** 字幕の文章についての、利用者の自由な質問に答えるためのプロンプト。 */
export function buildAskPrompt(req: Omit<AskLineRequest, 'type'>, language: ExplanationLanguage): PromptParts {
  const parts = [
    formatCaptionSequence(req.text, req),
    req.selection ? `学習者が見ている語句: "${req.selection}"` : '',
    req.explanation ? `画面に出ている解説:\n${req.explanation}` : '',
    ...(req.history ?? []).map((t) => `これまでの質問: ${t.question}\nこれまでの答え: ${t.answer}`),
    `質問: ${req.question}`,
  ];
  return {
    system:
      'あなたは日本語話者の英語学習を助けるチューターです。' +
      '動画の英語字幕を見ている学習者の質問に答えます。\n' +
      `答えは${LANGUAGE_LABEL[language]}で、質問への結論から書き、2〜5文で簡潔にまとめる。` +
      '例文が役立つときは短い英文を1〜2個、和訳を添えて挙げる。\n' +
      '質問に直接答え、聞かれていない訳や解説は繰り返さない。前置きは書かない。' +
      '見出し・太字・表などの Markdown は使わず、普通の文章で書く。\n' +
      '字幕だけでは決められないこと（話の筋・話し手の意図など）は推測だと断り、分からないことは分からないと書く。' +
      '質問の前提が間違っているときは、そう指摘する。' +
      '画面に出ている解説が誤っているときは、それに合わせず正しい内容を答える。\n' +
      (hasNeighbors(req) ? SPLIT_CAPTION_NOTE : ''),
    user: parts.filter(Boolean).join('\n\n'),
  };
}

/** 質問の答えから、指示に反して付いた Markdown の太字・見出しの記号を外す（画面では普通の文章で出すため）。 */
export function plainAnswer(raw: string): string {
  return raw.replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '').trim();
}
