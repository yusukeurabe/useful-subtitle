import { LETTERS } from './letters';

/** 1 つの品詞とその一般訳。フレーズ・旧形式は pos=null。 */
export interface WordSense {
  /** Cambridge 式の品詞コード（"V[I/T]" / "N[C]" / "Adj." …）。フレーズ・旧形式は null。 */
  pos: string | null;
  /** その品詞の一般的な訳語（最大3つ・中黒区切り）。 */
  gloss: string;
  /** その品詞の英語の定義（英英辞典風の短い1文）。旧キャッシュ等で無ければ省略。 */
  definition?: string;
}

/** AI 解説レスポンスを「品詞ごとの訳(senses)」と「文脈依存の説明(explanation)」に分解した結果。 */
export interface ParsedExplanation {
  /** 品詞ごとの訳。0 件以上。 */
  senses: WordSense[];
  /** 文脈に沿った説明文。 */
  explanation: string;
  /**
   * 文脈で変化形として使われていたときの原形（soiled → soil、went → go、children → child）。
   * 原形の音声を並べて出し、Cambridge へのリンクもこの語のページに向ける。
   */
  verbBase?: string;
}

/** 「原形: soil」の行（AI が返す・キャッシュに残す形）。 */
const VERB_BASE_LINE = new RegExp(
  String.raw`^\s*(?:[-・•]\s*|\*\s+)?\**原形\**\s*[:：]\s*\**\s*([${LETTERS}][${LETTERS}'’-]*)\s*\**\s*$`,
);

/** 原形の行を書く（キャッシュに残す正規の形）。 */
export function verbBaseLine(word: string): string {
  return `原形: ${word}`;
}

/**
 * 説明行より前にある「原形: soil」の行を取り除き、その語を返す（小文字）。
 * 説明行以降は本文なので触らない。行が無ければ text はそのまま。
 */
export function stripVerbBaseLine(raw: string): { text: string; verbBase?: string } {
  const lines = (raw ?? '').split('\n');
  let verbBase: string | undefined;
  const kept: string[] = [];
  let inExplanation = false;
  for (const line of lines) {
    if (!inExplanation && EXPL_LABEL.test(line)) inExplanation = true;
    const m = inExplanation ? null : line.match(VERB_BASE_LINE);
    if (m) {
      verbBase ??= m[1].replace(/’/g, "'").toLowerCase();
      continue;
    }
    kept.push(line);
  }
  return verbBase ? { text: kept.join('\n'), verbBase } : { text: raw };
}

/**
 * 「ラベル: 本文」の行（行頭の箇条書き記号は任意）。ラベルは最初のコロンまでの短い文字列。
 * 品詞かどうかはラベルを toPosCode にかけて判断する。
 */
const LABELED_LINE = /^\s*(?:[-・•]\s*|\*\s+)?([^:：|｜]{1,30}?)\s*[:：]\s*(.+?)\s*$/;
/**
 * そのまま品詞コードとして受け付ける形（プロンプトで指定したコード: N[C] V[I/T] Adj. …）。
 * 英字だけの形を何でも通すと、ward で AI が「ward: noun (N[C]) — …, so I'll give one line for it.」と
 * 考えた過程を書いたとき、見出し語の ward が品詞として通り、過程の文が訳語に出た。
 */
const POS_CODE = /^(?:[NV](?:\[[A-Za-z/]+\])?|(?:Adj|Adv|Pron|Prep|Conj|Det|Int)\.?)$/i;

/**
 * LLM は指示しても品詞を日本語名や英語の綴りで返すことがある（incremental で「形容詞:」が返り、
 * 行ごと捨てられて意味が空になった）。よく出る呼び方をプロンプトの品詞コードにそろえる。
 */
const POS_ALIASES: Record<string, string> = {
  名詞: 'N',
  可算名詞: 'N[C]',
  不可算名詞: 'N[U]',
  動詞: 'V',
  自動詞: 'V[I]',
  他動詞: 'V[T]',
  形容詞: 'Adj.',
  副詞: 'Adv.',
  代名詞: 'Pron.',
  前置詞: 'Prep.',
  接続詞: 'Conj.',
  限定詞: 'Det.',
  冠詞: 'Det.',
  間投詞: 'Int.',
  感動詞: 'Int.',
  noun: 'N',
  verb: 'V',
  adjective: 'Adj.',
  adverb: 'Adv.',
  pronoun: 'Pron.',
  preposition: 'Prep.',
  conjunction: 'Conj.',
  determiner: 'Det.',
  interjection: 'Int.',
};

/** ラベルから装飾（**太字**・`コード`）と括弧書き（「Adj.（形容詞）」の（形容詞））を外す。 */
function cleanLabel(raw: string): string {
  return raw
    .replace(/[*_`]/g, '')
    .replace(/\s*[(（][^)）]*[)）]\s*/g, '')
    .trim();
}

/** ラベルを品詞コードにする。品詞と認められなければ null（訳:・例: などはここで弾く）。 */
function toPosCode(label: string): string | null {
  const alias = POS_ALIASES[label] ?? POS_ALIASES[label.toLowerCase()];
  if (alias) return alias;
  return POS_CODE.test(label) ? label : null;
}
/**
 * 行の途中に出てくる品詞コード＋コロン（プロンプトで指定したコードのみ）。
 * AI が考えた過程と品詞行を1行にまとめて返すことがある（distillation で
 * 「名詞として辞書にある品詞は noun のみ。…なので N[U]: 蒸留・要約 | …」）。
 */
const EMBEDDED_POS = /(?:N|V)\[[A-Za-z/]+\]\s*[:：]|(?:Adj|Adv|Pron|Prep|Conj|Det|Int)\.\s*[:：]/g;

/** 訳語は単語の羅列なので句点を含まない。含むなら AI が考えた過程の文なので訳語として扱わない。 */
function looksLikeSentence(gloss: string): boolean {
  return /[。．]/.test(gloss);
}

/** 訳語として中身のある文字（かな・漢字・英字）を含むか。「…」「...」「-」だけの訳語は空とみなす（head-on で「…」が出た）。 */
function hasGlossContent(gloss: string): boolean {
  return /[぀-ヿ㐀-鿿A-Za-z]/.test(gloss);
}

/**
 * 訳語の代わりに「訳が無い」と書いた欄（「該当なし」「該当する訳なし」「N/A」）。
 * hamper が名詞（かご）で使われた字幕で、AI が動詞の行に「V[T]: 該当なし」と書き、そのまま訳語として出た。
 * 「該当しない」は inapplicable などの本物の訳語なので含めない。
 */
const PLACEHOLDER_GLOSS =
  /^[\s(（「[［*-]*(?:該当(?:する)?(?:語義|訳語|語|訳|意味|用法|品詞|項目)?(?:は|が)?\s*(?:なし|無し|ない|ありません)|(?:訳語|訳|意味|用法)なし|N\s*\/\s*A|not applicable)(?=$|[\s。．.)）」\]］(（|｜*:：—–-])/i;

/** 説明行より前に、訳語の代わりに「該当なし」などと書いた行があるか（AI に聞き直すかの判定用）。 */
export function hasPlaceholderGloss(raw: string): boolean {
  const lines = raw.split(/\r?\n/);
  const end = lines.findIndex((line) => EXPL_LABEL.test(line));
  return (end >= 0 ? lines.slice(0, end) : lines).some((line) =>
    line.split(/[:：]/).slice(1).some((part) => PLACEHOLDER_GLOSS.test(part)),
  );
}

/**
 * 出力の形式・手順について AI が書いた文（「品詞行の形式に従い、字幕の文脈を踏まえて出力します。」）。
 * 説明は語の意味を書く欄なので、プロンプトの用語（品詞行・説明行・品詞コード）や出力の形式に触れる文は出さない。
 */
// 「出力」だけでは判定しない（output の説明「データを出力する」まで消える）。形式・手順と一緒のときだけ。
const META_SENTENCE = /品詞行|説明行|品詞コード|形式に従|(?:形式|手順).*出力|出力.*(?:形式|手順)/;

/** 説明から出力の形式・手順についての文を取り除く（文単位。残りが無ければ ''）。 */
function dropMetaSentences(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      (line.match(/[^。]+。?/g) ?? [line])
        .filter((sentence) => !META_SENTENCE.test(sentence))
        .join('')
        .trim(),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 1 行を「品詞コード + 訳 (+ 英語の定義)」として読む。読めなければ null。
 * 行頭がラベルの通常の形に加え、考えた過程の後ろに品詞コードが続く行も、品詞コード以降だけを読む。
 */
export function readPosLine(line: string): WordSense | null {
  const m = line.match(LABELED_LINE);
  if (m) {
    const pos = toPosCode(cleanLabel(m[1]));
    if (pos) {
      const { gloss, definition } = splitGlossAndDefinition(m[2]);
      if (gloss && hasGlossContent(gloss) && !looksLikeSentence(gloss)) return definition ? { pos, gloss, definition } : { pos, gloss };
    }
  }
  // 行の途中の最後の品詞コードから読み直す（前にある考えた過程は捨てる）。
  const hits = [...line.matchAll(EMBEDDED_POS)];
  const last = hits[hits.length - 1];
  if (!last || last.index === undefined || last.index === 0) return null;
  return readPosLine(line.slice(last.index));
}

/** フレーズ・旧キャッシュ用の単一訳ラベル（訳: / 訳語:）。 */
const GLOSS_LINE = /^\s*訳(?:語)?\s*[:：]\s*(.+?)\s*$/;
/** 説明ラベル行（全角コロン可）。 */
const EXPL_LABEL = /^\s*説明\s*[:：]/;

/** 訳語の区切り（、 , ・ ／ /）を「・」に正規化し、最大3つに丸める。空なら ''。 */
function normalizeGloss(raw: string): string {
  return raw
    .split(/[、,・／/]/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join('・');
}

/** 定義の候補の番号（"[3]"・"［３］"・"候補3"）。 */
export const DEFINITION_NUMBER = /[[［]\s*([0-9０-９]+)\s*[\]］]|候補\s*([0-9０-９]+)/;
/** 日本語の文字と全角の記号の連なり。 */
const JAPANESE_RUN = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]+/;

/**
 * 英語の定義から、AI が書き足した作業メモを取り除く
 * （disgrace で「Cambridge候補[3]を用いる: to make people stop …」と出た）。
 * 番号があればその後ろだけを、日本語が混ざっていれば最も長い英語の部分だけを使う。
 * 英語の定義が残らなければ（番号の「3」だけのときも）''。保存済みの応答にも効くよう、表示のための読み取りで使う。
 */
export function cleanDefinition(raw: string): string {
  const ref = raw.match(DEFINITION_NUMBER);
  let text = ref ? raw.slice(ref.index! + ref[0].length) : raw;
  if (JAPANESE_RUN.test(text)) {
    text = text
      .replace(/[(（][^()（）]*[)）]/g, (paren) => (JAPANESE_RUN.test(paren.slice(1, -1)) ? '' : paren))
      .split(JAPANESE_RUN)
      .map((part) => part.trim())
      .reduce((longest, part) => (part.length > longest.length ? part : longest), '');
    // 「Cambridge」のような1語の切れ端は定義ではない。
    if (!/[A-Za-z]\S*\s+\S*[A-Za-z]/.test(text)) return '';
  }
  if (!/[A-Za-z]/.test(text)) return '';
  return (text === raw ? text : text.replace(/^[\s:;,.)\]>=–—-]+/, '')).trim();
}

/**
 * 「日本語訳 | English definition」を分ける。英語側は "/" を含みうるので、
 * 訳語の正規化（normalizeGloss）は日本語側だけにかける。定義が無ければ definition は付けない。
 * 「該当なし」などは訳語ではないので、訳語なし（''）として返す。
 */
function splitGlossAndDefinition(raw: string): { gloss: string; definition?: string } {
  const [ja, ...rest] = raw.split(/\s*[|｜]\s*/);
  const gloss = PLACEHOLDER_GLOSS.test(ja) ? '' : normalizeGloss(ja);
  const definition = cleanDefinition(rest.join(' ').trim());
  return definition ? { gloss, definition } : { gloss };
}

/**
 * AI の構造化レスポンスを分解する。
 * - 単語: 品詞ごとの行（"V[I/T]: 走る・運営する"）を senses に。
 * - フレーズ/旧キャッシュ: 品詞行が無く "訳:" があれば pos=null の 1 件にフォールバック。
 * - "説明:" 以降を explanation に。ラベルが一切無ければ全文を explanation とし、安全に劣化する。
 */
export function parseExplanation(raw: string): ParsedExplanation {
  const { text: body, verbBase } = stripVerbBaseLine((raw ?? '').trim());
  const parsed = parseExplanationBody(body.trim());
  return verbBase ? { ...parsed, verbBase } : parsed;
}

function parseExplanationBody(text: string): ParsedExplanation {
  if (!text) return { senses: [], explanation: '' };

  const lines = text.split('\n');
  const explIdx = lines.findIndex((l) => EXPL_LABEL.test(l));
  // 品詞・訳の探索は説明ラベルより前の行に限る（説明本文を訳として誤検出しない）。
  const headLines = explIdx >= 0 ? lines.slice(0, explIdx) : lines.slice();

  const senses: WordSense[] = [];
  const consumed = new Set<number>();

  headLines.forEach((line, i) => {
    const sense = readPosLine(line);
    if (!sense || !sense.pos) return;
    const { pos, gloss, definition } = sense;
    consumed.add(i);
    // LLM が同じ品詞行を繰り返すことがある（then で "Adv.: …" が2行出た）。
    // 同じ品詞は1行にまとめ、訳語は重複を除いて最大3つに丸める。英語の定義は最初のものを残す。
    const same = senses.find((s) => s.pos === pos);
    if (same) {
      same.gloss = normalizeGloss(`${same.gloss}・${gloss}`.split('・').filter((t, j, a) => a.indexOf(t) === j).join('・'));
      if (!same.definition && definition) same.definition = definition;
      return;
    }
    senses.push(definition ? { pos, gloss, definition } : { pos, gloss });
  });

  // 品詞行が 1 つも無いときだけ、フレーズ/旧形式の "訳:" を 1 件として拾う。
  if (senses.length === 0) {
    for (let i = 0; i < headLines.length; i++) {
      const m = headLines[i].match(GLOSS_LINE);
      if (!m) continue;
      const { gloss, definition } = splitGlossAndDefinition(m[1]);
      if (gloss && hasGlossContent(gloss)) {
        senses.push(definition ? { pos: null, gloss, definition } : { pos: null, gloss });
        consumed.add(i);
      }
      break;
    }
  }

  // 最後の砦: 品詞も「訳:」も読めなくても、「訳 | 英語の定義」の形の行があれば意味として残す。
  // 想定外の品詞名（助動詞 など）でも、意味の欄が丸ごと消えるよりはラベルのまま出す方がよい。
  if (senses.length === 0) {
    const i = headLines.findIndex((l) => /[|｜]/.test(l));
    if (i >= 0) {
      const m = headLines[i].match(LABELED_LINE);
      const label = m ? cleanLabel(m[1]) : '';
      const body = m ? m[2] : headLines[i].replace(/^\s*(?:[-・•]\s*|\*\s+)?/, '');
      const { gloss, definition } = splitGlossAndDefinition(body);
      if (gloss && hasGlossContent(gloss) && !looksLikeSentence(gloss)) {
        const pos = label && label.length <= 12 ? label : null;
        senses.push(definition ? { pos, gloss, definition } : { pos, gloss });
        consumed.add(i);
      }
    }
  }

  let explanation: string;
  if (explIdx >= 0) {
    const first = lines[explIdx].replace(/^\s*説明\s*[:：]\s*/, '');
    explanation = [first, ...lines.slice(explIdx + 1)].join('\n').trim();
  } else {
    // 品詞ラベルなのに訳語が読めなかった行（"adv: …"）も説明には出さない。
    const rest = headLines.filter((l, i) => !consumed.has(i) && !isPosLabelLine(l));
    // 品詞行が読めたのに「説明:」が無いとき、余りの行は AI の独り言のことがある
    // （it で "[1]" "Wait, that line breaks the required format. …" "[Pronoun row …]" が出た）。
    // 説明は日本語で書かせているので、日本語の無い行と「[…]」だけの行は捨てる。
    explanation = (senses.length > 0 ? rest.filter((l) => !isStrayLine(l)) : rest).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  return { senses, explanation: dropMetaSentences(explanation) };
}

/** 行頭が品詞ラベル（"adv:" "Adj.:" "形容詞:"）の行か。 */
function isPosLabelLine(line: string): boolean {
  const m = line.match(LABELED_LINE);
  if (!m) return false;
  const label = cleanLabel(m[1]);
  // 任意の英単語ラベル（"Note:"）は含めない。品詞コードと品詞の呼び名だけ。
  return /^(?:[NV](?:\[[A-Za-z/]+\])?|(?:Adj|Adv|Pron|Prep|Conj|Det|Int)\.?)$/i.test(label) || label in POS_ALIASES || label.toLowerCase() in POS_ALIASES;
}

/** 説明として出さない余りの行: 日本語を含まない行（英語の独り言）か、「[…]」だけの行（定義番号・プレースホルダ）。 */
function isStrayLine(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (/^[[［][^\]］]*[\]］]$/.test(t)) return true;
  return !/[぀-ヿ㐀-鿿]/.test(t);
}

/** 文まるごとの意味を「和訳(全文)」と「解説」に分解した結果。 */
export interface SentenceMeaning {
  /** 文全体の日本語訳（丸めず全文を保持）。無ければ ''。 */
  translation: string;
  /** イディオム・文法などの解説。 */
  explanation: string;
}

/**
 * 文の応答の「訳:」の行。説明が先の応答（今の形式）では最後の「訳:」、訳が先の応答（以前の形式）では最初のものを使う。
 * 説明の本文に「訳:」で始まる行があっても、和訳と取り違えないため。
 */
function findTranslationLine(text: string): RegExpMatchArray | null {
  const all = [...text.matchAll(/^訳(?:語)?[ \t]*[:：][ \t]*(.+?)[ \t]*$/gm)];
  const explanationAt = text.search(/^説明[ \t]*[:：]/m);
  const explanationFirst = explanationAt >= 0 && all.length > 0 && explanationAt < all[0].index;
  return (explanationFirst ? all[all.length - 1] : all[0]) ?? null;
}

/** 和訳の末尾が「…」という意味になります。 のような説明の形か。 */
const MEANING_ENDING = /[」』]\s*(?:という|といった|との|の)(?:意味|ニュアンス|意)(?:に(?:なる|なります)|です|だ|である|となる|となります)?[。．.]?\s*$/;

/** 英文そのものが字幕の話をしているか（「字幕」が本物の訳語になる）。 */
const ABOUT_CAPTIONS = /subtitle|caption/i;
/** 英文そのものが言葉の意味の話をしているか（「…という意味です」が本物の訳になる）。 */
const ABOUT_MEANING = /\bmean|\bsense\b|\bstands? for\b|\bsignif|\btranslat|\bdefin/i;

/** 和訳の欄に、字幕のつながりや意味の説明が混ざっているか。source は元の英文。 */
function isCommentary(translation: string, source: string): boolean {
  return (
    (translation.includes('字幕') && !ABOUT_CAPTIONS.test(source)) ||
    (MEANING_ENDING.test(translation) && !ABOUT_MEANING.test(source))
  );
}

/** 文の応答の「訳:」の行に、和訳以外の文章が混ざっているか（AI に聞き直すかの判定用）。 */
export function hasTranslationCommentary(raw: string, source: string): boolean {
  const m = findTranslationLine(raw);
  return m !== null && isCommentary(m[1], source);
}

/** 末尾の「…」という意味 のかぎ括弧の中身（入れ子は外側）を取り出す。無ければ ''。 */
function quotedMeaning(text: string): string {
  const ending = text.match(MEANING_ENDING);
  if (!ending || ending.index === undefined) return '';
  let depth = 0;
  for (let i = ending.index; i >= 0; i--) {
    if (/[」』]/.test(text[i])) depth++;
    else if (/[「『]/.test(text[i]) && --depth === 0) return text.slice(i + 1, ending.index).trim();
  }
  return '';
}

/** 聞き直しても混ざっていた説明を取り除き、和訳だけにする。和訳が残らなければ ''。 */
function stripCommentary(translation: string, source: string): string {
  if (!isCommentary(translation, source)) return translation;
  const text = translation.replace(/[（(][^（）()]*字幕[^（）()]*[）)]/g, '').trim();
  if (!isCommentary(text, source)) return text;
  const quoted = quotedMeaning(text);
  if (quoted) return quoted;
  return (text.match(/[^。]+。?/g) ?? [])
    .filter((sentence) => !isCommentary(sentence, source))
    .join('')
    .trim();
}

/**
 * 文用の構造化レスポンス（「説明: …」「訳: …」。順序はどちらでもよい）を分解する。
 * 単語用 parseExplanation と違い、訳は正規化・件数丸めをせず全文を保持する。
 * 訳に混ざった説明（「前後の字幕とつなげると、「…」という意味になります。」）は除く。source は元の英文。
 * 和訳が残らないときは、その文章を和訳としては出さず解説の先頭に回す。
 * ラベルが無い場合は translation='' とし全文を explanation に（安全に劣化）。
 */
export function parseSentenceMeaning(raw: string, source = ''): SentenceMeaning {
  const text = (raw ?? '').trim();
  if (!text) return { translation: '', explanation: '' };

  const transMatch = findTranslationLine(text);
  // 「訳:」の行を抜いた残りから説明を読む（訳が説明の後ろにあっても、解説に混ぜない）。
  const rest = transMatch
    ? text.slice(0, transMatch.index) + text.slice(transMatch.index! + transMatch[0].length)
    : text;
  const explMatch = rest.match(/^説明[ \t]*[:：]\s*([\s\S]+)$/m);

  const written = transMatch ? transMatch[1].trim() : '';
  const translation = stripCommentary(written, source);

  let explanation: string;
  if (explMatch) {
    explanation = explMatch[1].trim();
  } else if (transMatch) {
    explanation = rest.trim();
  } else {
    explanation = text;
  }
  if (written && !translation) explanation = [written, explanation].filter(Boolean).join('\n');

  return { translation, explanation };
}
