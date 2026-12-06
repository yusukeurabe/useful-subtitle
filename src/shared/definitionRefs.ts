import type { DefinitionGroup, GrammarCodes } from './dictionary';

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

/** 全角数字を半角にして数値にする。 */
function toNumber(digits: string): number {
  return Number(digits.replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)));
}

/**
 * AI の応答の「訳 | [番号]」を「訳 | Cambridge の原文」に置き換える。
 * 存在しない番号なら、番号の後ろに書き足された文があればそれを、無ければ英語の部分ごと取り除く。
 * 縦棒の後ろが番号で始まらない行（AI 自身の定義・説明の行）は変えない。
 */
export function resolveDefinitionRefs(raw: string, candidates: NumberedDefinition[]): string {
  if (candidates.length === 0) return raw;
  return raw
    .split(/\r?\n/)
    .map((line) => {
      const m = line.match(DEFINITION_REF);
      if (!m || m.index === undefined) return line;
      const head = line.slice(0, m.index);
      const found = candidates.find((c) => c.n === toNumber(m[1]));
      if (found) return `${head} | ${found.text}`;
      const rest = m[2].trim();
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
