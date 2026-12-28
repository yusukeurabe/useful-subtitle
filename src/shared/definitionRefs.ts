import type { DefinitionGroup, GrammarCodes } from './dictionary';
import { cleanDefinition, DEFINITION_NUMBER, readPosLine } from './explanation';

/** AI に渡す定義の候補（番号付き）。 */
export interface NumberedDefinition {
  /** 通し番号（1 から。品詞をまたいで振る）。 */
  n: number;
  /** その定義の見出しの品詞（"adjective" など）。 */
  pos: string;
  /** Cambridge の定義の原文。 */
  text: string;
}

/** 品詞ごとの定義に、品詞をまたいで 1 から通し番号を振る。 */
export function numberDefinitions(groups: DefinitionGroup[] | undefined): NumberedDefinition[] {
  const out: NumberedDefinition[] = [];
  for (const g of groups ?? []) {
    for (const text of g.defs) out.push({ n: out.length + 1, pos: g.pos, text });
  }
  return out;
}

/**
 * 縦棒の後ろが「[番号]」で始まる部分（全角の ｜ ［ ］ ・全角数字も可）。番号の後ろの書き足しも拾う。
 * [1, 3] や [1・3] のように複数の番号を並べたときは最初の番号を使う。
 */
const DEFINITION_REF = /\s*[|｜]\s*[[［]\s*([0-9０-９]+)[^\]］]*[\]］](.*)$/;

/**
 * 縦棒の後ろが、角括弧の無い番号だけ（"3"・"(3)"・"3."・"1, 3"）か、番号と区切りで始まる部分（"3: a failure"）。
 * pickle で「苦境・窮地 | 3」と返り、番号がそのまま定義として出た。
 * "3 people who …" や "3.5 metres" のような、数字で始まる定義の文は拾わない。
 */
const BARE_NUMBER_REF =
  /[|｜]\s*[(（#＃]?\s*([0-9０-９]{1,2})(?:\s*[,、・/／]\s*[0-9０-９]{1,2})*\s*(?:[)）.．:：。]*\s*$|[)）.．:：]+\s+(\S.*)$|[）．：]+(\S.*)$)/;

/** 説明行より前に、定義の欄が角括弧の無い番号だけの行があるか（以前の版が番号のまま保存した応答の判定用）。 */
export function hasUnresolvedNumber(raw: string): boolean {
  const lines = raw.split(/\r?\n/);
  const end = lines.findIndex((line) => /^\s*説明\s*[:：]/.test(line));
  return (end >= 0 ? lines.slice(0, end) : lines).some((line) => {
    const m = line.match(BARE_NUMBER_REF);
    return m !== null && !m[2] && !m[3];
  });
}

/** 全角数字を半角にして数値にする。 */
function toNumber(digits: string): number {
  return Number(digits.replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)));
}

/** Cambridge の品詞名（最後の語）→ 品詞コードの種類。ここに無い品詞（number・prefix など）は照合しない。 */
const POS_KIND: Record<string, string> = {
  noun: 'n',
  verb: 'v',
  adjective: 'adj',
  adverb: 'adv',
  pronoun: 'pron',
  preposition: 'prep',
  conjunction: 'conj',
  determiner: 'det',
  predeterminer: 'det',
  exclamation: 'int',
  interjection: 'int',
};

/**
 * 品詞行の品詞と候補の品詞が食い違うか。AI は「品詞の合わない候補は選ばない」と指示しても、
 * 訳語に引っ張られて別の品詞の番号を書く（bust の動詞「失敗する」に名詞の "a failure"）。
 * どちらかの品詞が分からないときは食い違いとみなさない。
 */
function isPosMismatch(head: string, candidatePos: string): boolean {
  const linePos = readPosLine(head)?.pos;
  if (!linePos) return false;
  const lineKind = linePos.replace(/\[.*$|\.$/, '').toLowerCase();
  // "verb (soil)" は原形の注記を外し、"modal verb"・"plural noun" は最後の語で見る。
  const kinds = candidatePos
    .replace(/\s*\(.*\)$/, '')
    .split(/\s*,\s*/)
    .map((p) => POS_KIND[p.trim().split(/\s+/).pop()?.toLowerCase() ?? '']);
  return kinds.every((k) => k !== undefined && k !== lineKind);
}

/**
 * 「訳 | Cambridge候補[3]を用いる: …」のように、番号の前に作業メモが付いた行を整える。
 * 番号の候補の原文に置き換え、「候補[3]は合わない」のように使わないと書いた番号なら後ろの英語だけを残す。
 */
function resolveNotedRef(line: string, candidates: NumberedDefinition[]): string {
  const bar = line.match(/^(.*?)\s*[|｜]\s*(.*)$/);
  const ref = bar?.[2].match(DEFINITION_NUMBER);
  if (!bar || !ref) return line;
  const head = bar[1];
  const found = candidates.find((c) => c.n === toNumber(ref[1] ?? ref[2]));
  const rejected = /ない|なし|無し|せず|違/.test(bar[2]);
  if (found && !rejected) return isPosMismatch(head, found.pos) ? head : `${head} | ${found.text}`;
  const rest = cleanDefinition(bar[2]);
  return rest ? `${head} | ${rest}` : head;
}

/**
 * AI の応答の「訳 | [番号]」を「訳 | Cambridge の原文」に置き換える。
 * 存在しない番号なら、番号の後ろに書き足された文があればそれを、無ければ英語の部分ごと取り除く。
 * 番号の候補が品詞行と違う品詞なら、間違った定義を見せないよう英語の部分ごと取り除く。
 * 番号の前に作業メモが付いた行や、角括弧を付けずに番号だけを書いた行も同じように整える。番号の無い行（AI 自身の定義）と説明行以降は変えない。
 */
export function resolveDefinitionRefs(raw: string, candidates: NumberedDefinition[]): string {
  if (candidates.length === 0) return raw;
  let inExplanation = false;
  return raw
    .split(/\r?\n/)
    .map((line) => {
      if (inExplanation || /^\s*説明\s*[:：]/.test(line)) {
        inExplanation = true;
        return line;
      }
      const m = line.match(DEFINITION_REF) ?? line.match(BARE_NUMBER_REF);
      if (!m || m.index === undefined) return resolveNotedRef(line, candidates);
      const head = line.slice(0, m.index).trimEnd();
      const found = candidates.find((c) => c.n === toNumber(m[1]));
      if (found && isPosMismatch(head, found.pos)) return head;
      if (found) return `${head} | ${found.text}`;
      const rest = (m[2] ?? m[3] ?? '').trim();
      return rest ? `${head} | ${rest}` : head;
    })
    .join('\n');
}

/** 行頭の名詞・動詞のラベル（AI が日本語名や英語名で返したときも拾う）。 */
const LEADING_NOUN_VERB =
  /^(\s*(?:[-・•]\s*|\*\s+)?)(N|V|名詞|可算名詞|不可算名詞|動詞|自動詞|他動詞|noun|verb)(?:\[[^\]\n]*\])?(?=\s*[:：])/i;
/** 行の途中の名詞・動詞の品詞コード（考えた過程の後ろに品詞行が続く行用）。 */
const EMBEDDED_NOUN_VERB = /(^|[^A-Za-z])([NV])\[[^\]\n]*\](?=\s*[:：])/g;

/** ラベルが名詞か動詞か。どちらでもなければ null。 */
function nounOrVerb(label: string): 'noun' | 'verb' | null {
  if (/^(N|名詞|可算名詞|不可算名詞|noun)$/i.test(label)) return 'noun';
  if (/^(V|動詞|自動詞|他動詞|verb)$/i.test(label)) return 'verb';
  return null;
}

/**
 * AI の品詞行の名詞・動詞のコードを Cambridge の文法コードに差し替える（"N[C]: …" → "N[C/U]: …"）。
 * 可算・不可算や自動詞・他動詞は AI に推測させると辞書と食い違うため、辞書の表記に揃える。
 * Cambridge にコードが無い品詞の行と、説明行以降は変えない。
 */
export function applyGrammarCodes(raw: string, grammar: GrammarCodes | undefined): string {
  if (!grammar || (!grammar.noun && !grammar.verb)) return raw;
  const codeOf = (label: string): string | null => {
    const kind = nounOrVerb(label);
    const code = kind ? grammar[kind] : undefined;
    return kind && code ? `${kind === 'noun' ? 'N' : 'V'}[${code}]` : null;
  };
  let inExplanation = false;
  return raw
    .split('\n')
    .map((line) => {
      if (inExplanation || /^\s*説明\s*[:：]/.test(line)) {
        inExplanation = true;
        return line;
      }
      const lead = line.match(LEADING_NOUN_VERB);
      if (lead) {
        const code = codeOf(lead[2]);
        return code ? lead[1] + code + line.slice(lead[0].length) : line;
      }
      return line.replace(EMBEDDED_NOUN_VERB, (all, pre: string, k: string) => {
        const code = codeOf(k);
        return code ? pre + code : all;
      });
    })
    .join('\n');
}
