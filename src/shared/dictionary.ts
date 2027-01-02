import { restoreDroppedG } from './droppedG';
import { LETTERS, stripAccents } from './letters';

/** Cambridge の見出し語の定義（品詞ごと）。 */
export interface DefinitionGroup {
  /** その見出しの品詞（"adjective"。1つの見出しに品詞が複数あれば "adverb, adjective"）。 */
  pos: string;
  /** 定義の原文（ページに出てくる順・重複なし・最大8個）。 */
  defs: string[];
}

/**
 * Cambridge の見出し語の文法コード（名詞の可算 C・不可算 U、動詞の自動詞 I・他動詞 T）。
 * 両方あれば "C/U"・"I/T"。辞書にコードが無い品詞は省略。
 */
export interface GrammarCodes {
  noun?: string;
  verb?: string;
}

/** 辞書から得る単語情報（発音記号と音源URL、見出し語の品詞と定義）。 */
export interface WordInfo {
  ipa: string | null;
  audioUrl: string | null;
  /** 辞書に載っている見出し語の品詞（"adjective" など英語・出現順・重複なし）。取れなければ省略。 */
  pos?: string[];
  /** Cambridge の見出し語の定義（品詞ごと）。取れなければ省略。 */
  definitions?: DefinitionGroup[];
  /** Cambridge の見出し語の文法コード（C/U・I/T）。取れなければ省略。 */
  grammar?: GrammarCodes;
  /**
   * 引いた語と違う Cambridge の見出し語のページを使ったときの見出し語（strips → strip、cats → cat）。
   * Cambridge へのリンクをこの語のページに向けるため。引いた語のページをそのまま使えたときは省略。
   */
  headword?: string;
  /**
   * 引いた語が変化形で、Cambridge の音声が原形のものだったときの原形（cats → cat、walked → walk）。
   * このとき ipa・audioUrl は変化形のもの（予備APIにも無ければ null）。
   */
  base?: BaseWord;
  /** Cambridge のページに載っている変化形（go → went・gone など。主に不規則変化・小文字）。無ければ省略。 */
  inflections?: string[];
  /** Cambridge を読めず、予備の辞書だけで作った結果なら true（語の有無を判断する根拠にしない）。 */
  cambridgeFailed?: boolean;
}

/** 原形の語と、その Cambridge の発音。 */
export interface BaseWord {
  word: string;
  ipa: string | null;
  audioUrl: string | null;
}

/** 品詞が1つ以上あるときだけ pos を付ける（空配列は持たない）。 */
function withPos(info: WordInfo, pos: string[]): WordInfo {
  return pos.length > 0 ? { ...info, pos } : info;
}

/** 定義が1つ以上あるときだけ definitions を付ける（空配列は持たない）。 */
function withDefinitions(info: WordInfo, definitions: DefinitionGroup[]): WordInfo {
  return definitions.length > 0 ? { ...info, definitions } : info;
}

// 許可する語の構成文字（アクセント付きを含む英字・数字・内部アポストロフィ・ハイフン）。
const KEEP = `${LETTERS}0-9'’\\-`;

/**
 * 選択文字列を辞書照合・URL生成用に正規化する。
 * 前後の空白/記号を除去、連続空白を1つに、内部の `'`/`-` は保持、小文字化。
 */
export function normalizeWord(selection: string): string {
  return selection
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(new RegExp(`^[^${KEEP}]+`), '')
    .replace(new RegExp(`[^${KEEP}]+$`), '')
    .toLowerCase();
}

// 語末に付いて辞書の見出し語には無い形にする短縮（所有格・be/have/will/would/am の短縮）。
// n't は外さない：don't・won't・can't は辞書の見出し語で、外すと発音も意味も変わる（won't → wo）。
const CLITIC_RE = new RegExp(`^(.*[${LETTERS}0-9])'(?:s|ll|ve|re|d|m)$`);
const TRAILING_APOSTROPHE_RE = new RegExp(`[${LETTERS}0-9]'$`);
// 's を外すと意味が変わる、それ自体が見出し語の語。
const KEEP_WHOLE = new Set(["let's"]);

/**
 * 辞書・発音を引くときの見出し語。hull's → hull、he'll → he、boys' → boys のように
 * 語末の短縮と所有格のアポストロフィを外す。traipsin' のように g を落とした形は traipsing に戻す。字幕上の語と AI に渡す語は元のまま使う。
 */
export function dictionaryHeadword(selection: string): string {
  const w = normalizeWord(selection).replace(/’/g, "'");
  if (!isSingleWord(w) || KEEP_WHOLE.has(w)) return w;
  const restored = restoreDroppedG(w);
  if (restored) return restored;
  const m = CLITIC_RE.exec(w);
  if (m) return m[1];
  // 複数形の所有格（boys'）。単数に戻すかは別の話なので、アポストロフィだけ外す。
  return TRAILING_APOSTROPHE_RE.test(w) ? w.slice(0, -1) : w;
}

/** 正規化後に内部空白が無く、空でなければ「単語」とみなす。 */
export function isSingleWord(selection: string): boolean {
  const w = normalizeWord(selection);
  return w.length > 0 && !/\s/.test(w);
}

export const CAMBRIDGE_BASE = 'https://dictionary.cambridge.org';

/** Cambridge（英英・アメリカ英語版 /us/）の URL。単語は直接ページ、フレーズは検索エンドポイント。 */
export function cambridgeUrl(selection: string): string {
  const norm = normalizeWord(selection);
  if (isSingleWord(selection)) {
    return `${CAMBRIDGE_BASE}/us/dictionary/english/${encodeURIComponent(dictionaryHeadword(norm))}`;
  }
  // goin' home のまま検索すると綴りの候補の一覧に飛ぶので、g を補って検索する。
  const query = norm.split(' ').map((w) => restoreDroppedG(w) ?? w).join(' ');
  return `${CAMBRIDGE_BASE}/us/search/direct/?datasetsearch=english&q=${encodeURIComponent(query)}`;
}

/**
 * Cambridge が転送した先の URL（Response.url）から見出し語を取り出す。辞書ページでなければ null。
 * Cambridge は変化形を原形のページへ転送する（cats → /dictionary/english/cat?q=cats）。
 */
export function cambridgeRedirectTarget(url: string | undefined): string | null {
  const m = /\/dictionary\/english\/([^/?#]+)/.exec(url ?? '');
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]).toLowerCase();
  } catch {
    return null;
  }
}

/**
 * 規則変化の語尾（-s・-es・-ies・-ed・-ing・-er・-est）を外した原形の候補（元の語は含めない）。
 * strips → strip、tries → try、stopped → stop、making → make など。辞書に無い候補も混ざる。
 */
export function inflectionBaseCandidates(word: string): string[] {
  const w = word.toLowerCase();
  const out: string[] = [];
  const add = (stem: string, suffix = ''): void => {
    if (stem.length < 2) return;
    const base = stem + suffix;
    if (base !== w && !out.includes(base)) out.push(base);
  };
  // stopped → stopp → stop、bigger → bigg → big のように、語尾の前で重ねた子音を戻す。
  const undouble = (stem: string): void => {
    if (/([b-df-hj-np-tv-z])\1$/.test(stem)) add(stem.slice(0, -1));
  };
  const endsWith = (suffix: string): string | null =>
    w.length > suffix.length + 1 && w.endsWith(suffix) ? w.slice(0, -suffix.length) : null;

  for (const suffix of ['ies', 'ied', 'ier', 'iest']) {
    const stem = endsWith(suffix);
    if (stem) add(stem, 'y');
  }
  const ying = endsWith('ying');
  if (ying) add(ying, 'ie'); // dying → die
  const es = endsWith('es');
  if (es) add(es);
  const s = endsWith('s');
  if (s && !s.endsWith('s')) add(s);
  for (const suffix of ['ed', 'ing', 'er', 'est']) {
    const stem = endsWith(suffix);
    if (!stem) continue;
    add(stem);
    add(stem, 'e'); // making → make、hoped → hope、larger → large
    undouble(stem);
  }
  return out;
}

/**
 * 動詞の活用形（-s・-es・-ies・-ed・-ied・-ing）に見える語の、原形の候補（soiled → soil）。
 * soiled・tired のように活用形そのものが形容詞の見出し語になっていると、Cambridge は原形へ転送しない。
 * 文脈で動詞として使われたときに原形の動詞を引けるよう使う。-er・-est（比較級）は動詞ではないので外す。
 */
export function verbBaseCandidates(word: string): string[] {
  return /(?:s|ed|ing)$/.test(word.toLowerCase()) ? inflectionBaseCandidates(word) : [];
}

/** word が base に -ed・-ing・-er・-est をそのまま付けた形か（scared と scar）。 */
function isPlainSuffixed(word: string, base: string): boolean {
  return ['ed', 'ing', 'er', 'est'].some((suffix) => word === base + suffix);
}

/**
 * base は語尾の前で子音を重ねる語なのに、word は重ねていない（＝word は別の語の変化形）か。
 * scar のページには「-rr-」とあり scarred になるので、scared は scar ではなく scare の変化形と分かる。
 * travel のように「-ll-」と「-l-」の両方が載る語は、重ねない形も認める。
 */
export function breaksDoubling(word: string, base: string, inflections: string[] | undefined): boolean {
  if (!inflections || !isPlainSuffixed(word, base) || inflections.includes(word)) return false;
  const marks = inflections.join(' ');
  return /-([a-z])\1-/.test(marks) && !/-[a-z]-/.test(marks);
}

/**
 * 綴りだけでは原形か決めきれない組か。hazing は haz にも haze にも見える。
 * 重ねや e の脱落が起こりうる形（母音1つ＋子音、または c・g・s・u・v・z で終わる）だけを対象にする。
 */
export function isAmbiguousStem(word: string, base: string): boolean {
  return isPlainSuffixed(word, base) && /(?:^|[^aeiou])[aeiouy][^aeiouwxy]$|[cgsuvz]$/.test(base);
}

/** 綴り違い（realise / realize、colour / color）。長さがほぼ同じで、末尾2文字以内の違いだけ。 */
function isSpellingVariant(a: string, b: string): boolean {
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return i >= Math.min(a.length, b.length) - 2;
}

/**
 * Cambridge の転送先の見出し語が、引いた語と同じ語とみなせるか。
 * 同じ語・規則変化の原形（cats → cat）・綴り違い（realise → realize）・アクセントの有無だけの違い（naïve → naive）なら true。
 * Cambridge は strips を median（median strip の見出し）へ転送するなど、別の語へ飛ばすことがあるため、
 * それ以外の転送先は使わない。
 */
export function isRelatedHeadword(word: string, target: string): boolean {
  const w = stripAccents(word.toLowerCase());
  const t = stripAccents(target.toLowerCase());
  if (w === t || isSpellingVariant(w, t)) return true;
  return inflectionBaseCandidates(w).some((base) => base === t || isSpellingVariant(base, t));
}

/**
 * target が word の規則変化の原形か（cats → cat、colours → color）。
 * 綴り違い（realise → realize、traveller → traveler）は原形ではないので含めない。
 */
export function isInflectionBase(word: string, target: string): boolean {
  const w = stripAccents(word.toLowerCase());
  const t = stripAccents(target.toLowerCase());
  const bases = inflectionBaseCandidates(w);
  if (bases.includes(t)) return true;
  return w !== t && !isSpellingVariant(w, t) && bases.some((base) => isSpellingVariant(base, t));
}

/**
 * extractCambridgeWordInfo が発音を取る US セクションが、どの見出し語のものか。
 * walked のページは見出し語 walked に米音声が無く、続く見出し語 walk の音声が取れる。
 */
export function cambridgePronouncedWord(html: string): string | null {
  const us = US_SECTION.exec(html);
  if (!us) return null;
  const heads = [...html.slice(0, us.index).matchAll(/class="hw dhw"[^>]*>([\s\S]*?)<\/span>/g)];
  const last = heads[heads.length - 1];
  return last ? cleanDefinition(last[1]).toLowerCase() || null : null;
}

/** 単語の見出し（成句の見出しには付かない）。 */
const WORD_HEADWORD = 'class="hw dhw"';

/**
 * 引いた語のページが、その語ではなく成句のページなら、その成句の題を返す（違えば null）。
 * Cambridge は stacks を原形 stack へ転送せず、成句「the stacks」（図書館の書庫）だけのページを返す
 * （looks → someone's looks、sights → the sights なども同じ）。
 * 先頭の辞書に単語の見出しが無く成句で始まるページのうち、成句の題が引いた語と違うもの、
 * または後ろの辞書にも単語の見出しが無いものを成句のページとみなす。
 * goods のように題が同じ語で、後ろの辞書に単語の見出しもあるページは、その語のページとして使う。
 */
export function cambridgePhrasePageTitle(word: string, html: string): string | null {
  const first = html.indexOf(DICTIONARY_MARK);
  const second = first < 0 ? -1 : html.indexOf(DICTIONARY_MARK, first + 1);
  const main = html.slice(Math.max(first, 0), second < 0 ? undefined : second);
  if (main.includes(WORD_HEADWORD)) return null;
  const title = /<h2\s+class="headword[\s"][^>]*>([\s\S]*?)<\/h2>/i.exec(main);
  if (!title) return null;
  const phrase = cleanDefinition(title[1]).toLowerCase();
  return phrase !== word.toLowerCase() || !html.includes(WORD_HEADWORD) ? phrase : null;
}

/**
 * 単語のページに、成句 phrase が載っているか。成句のページ（the ropes）の元になった単語（rope）を、
 * 綴りが近いだけの別の語（略語の ROP）と見分けるために使う。
 */
export function cambridgePageHasPhrase(html: string, phrase: string): boolean {
  if (!html.includes(WORD_HEADWORD)) return false;
  const titles = html.matchAll(/<span\s+class="phrase-title[\s"][^>]*>([\s\S]*?)<\/span>\s*(?=<(?!\/span))/gi);
  return [...titles].some((m) => cleanDefinition(m[1]).toLowerCase().includes(phrase));
}

interface RawPhonetic {
  text?: unknown;
  audio?: unknown;
}
interface RawEntry {
  phonetic?: unknown;
  phonetics?: unknown;
  meanings?: unknown;
}

/**
 * 無料辞書API（api.dictionaryapi.dev）の応答から IPA と音源URLを取り出す。
 * 音源は US → UK → 最初の非空 の優先。IPA は選んだ音源の text → 最初の text → 代表 phonetic。
 * 不正/空入力でも例外を投げず {null,null}。
 */
export function extractWordInfo(json: unknown): WordInfo {
  const entries: RawEntry[] = Array.isArray(json) ? (json as RawEntry[]) : [];
  const phonetics: RawPhonetic[] = entries.flatMap((e) =>
    Array.isArray(e?.phonetics) ? (e.phonetics as RawPhonetic[]) : [],
  );

  const audios = phonetics.filter(
    (p): p is RawPhonetic & { audio: string } =>
      typeof p?.audio === 'string' && p.audio.length > 0,
  );
  const chosen =
    audios.find((p) => /-us\.\w+(\?.*)?$/i.test(p.audio)) ??
    audios.find((p) => /-uk\.\w+(\?.*)?$/i.test(p.audio)) ??
    audios[0] ??
    null;
  // 古い収録語はプロトコル相対（//ssl.gstatic.com/...）で返るため https に揃える。
  const audioUrl = chosen
    ? chosen.audio.startsWith('//') ? `https:${chosen.audio}` : chosen.audio
    : null;

  const textOf = (p: RawPhonetic | null): string | null =>
    p && typeof p.text === 'string' && p.text.length > 0 ? p.text : null;
  const firstText = phonetics.map(textOf).find((t): t is string => t !== null) ?? null;
  const topPhonetic =
    entries
      .map((e) => (typeof e?.phonetic === 'string' && e.phonetic.length > 0 ? e.phonetic : null))
      .find((t): t is string => t !== null) ?? null;
  const ipa = textOf(chosen) ?? firstText ?? topPhonetic ?? null;

  const pos = entries.flatMap((e) =>
    Array.isArray(e?.meanings)
      ? (e.meanings as Array<{ partOfSpeech?: unknown }>).map((m) => m?.partOfSpeech)
      : [],
  );
  return withPos({ ipa, audioUrl }, unique(pos));
}

/** 文字列だけを取り出し、前後の空白を除いて重複を省く（出現順は保つ）。 */
function unique(values: unknown[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    const t = typeof v === 'string' ? v.trim().toLowerCase() : '';
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** 見出し・派生語の品詞の span（語義ごとの "pos dsense_pos" は含めない）。 */
const POS_SPAN = /<span\s+class="pos\s+dpos"[^>]*>([^<]*)<\/span>/gi;

/**
 * Cambridge 英英ページ HTML から見出し語の品詞を出現順・重複なしで取り出す。
 * 派生語（incremental のページの incrementally など）も同じ pos-header に品詞を持つが、
 * 見出し語（class="hw"）が無いので除く。見出し語の品詞だけを AI に渡すため。
 */
export function extractCambridgePartsOfSpeech(html: string): string[] {
  if (!html) return [];
  const found: string[] = [];
  for (const m of html.matchAll(POS_SPAN)) {
    const header = html.lastIndexOf('pos-header', m.index);
    if (header < 0) continue;
    if (!/class="hw[\s"]/.test(html.slice(header, m.index))) continue;
    found.push(m[1]);
  }
  return unique(found);
}

/** 1つの品詞につき AI に渡す定義の候補の上限。 */
const MAX_DEFINITIONS_PER_POS = 8;

/**
 * Cambridge 英英ページ HTML から見出し語の定義を品詞ごとに取り出す。
 * 品詞の判定は extractCambridgePartsOfSpeech と同じく、pos-header の品詞の前に
 * 見出し語（class="hw"）があるものだけ（派生語 runon の定義は除く）。
 * 成句（phrase-block。then and there など）の定義も除く: 今の見出し語の pos-header と語義（dsense）の
 * 始まりの両方より後に成句が始まっていれば、その定義は成句のもの。
 */
export function extractCambridgeDefinitions(html: string): DefinitionGroup[] {
  if (!html) return [];
  const groups: DefinitionGroup[] = [];
  for (const m of html.matchAll(/<div\s+class="def\s+ddef_d[^"]*"[^>]*>/gi)) {
    const header = html.lastIndexOf('pos-header', m.index);
    if (header < 0) continue;
    // 前の見出し語の成句で後の見出し語の定義を除かないよう、今の pos-header より後の成句だけを見る。
    const ph = html.lastIndexOf('phrase-block', m.index);
    if (ph > header && ph > html.lastIndexOf('dsense', m.index)) continue;
    const pos = headwordPos(html.slice(header, m.index));
    if (!pos) continue;
    const start = m.index + m[0].length;
    const end = html.indexOf('</div>', start);
    if (end < 0) continue;
    const text = cleanDefinition(html.slice(start, end));
    if (!text) continue;
    let group = groups.find((g) => g.pos === pos);
    if (!group) {
      group = { pos, defs: [] };
      groups.push(group);
    }
    if (group.defs.length < MAX_DEFINITIONS_PER_POS && !group.defs.includes(text)) group.defs.push(text);
  }
  return groups;
}

/** 文法コードの span（"[ I or T ]"・"[ C usually singular ]" など。中身は </a> まで）。 */
const GRAM_SPAN = /<span\s+class="gram\s+dgram"[^>]*>([\s\S]*?)<\/a>/gi;

/**
 * Cambridge 英英ページ HTML から見出し語の文法コードを品詞ごとにまとめる。
 * 名詞は C（可算）・U（不可算）、動詞は I（自動詞）・T（他動詞）だけを見て、両方あれば "C/U"・"I/T"。
 * 見出し（noun [ C or U ]）と語義ごと（[ T ]）のコードを合わせる。成句（phrase-block）と派生語（runon）のコードは除く。
 * 基本は最初の辞書（Cambridge Advanced Learner's）だけを使う。ビジネス英語など後ろの辞書は
 * 同じ語でも別の扱いをしていることがあるため。ただし最初の辞書にコードが無い品詞は、
 * コードのある最初の後ろの辞書で補う（side の動詞 [ I always + adv/prep ] は American Dictionary にだけあり、
 * 補わないと AI の推測した V[T] がそのまま出ていた）。
 */
export function extractCambridgeGrammar(html: string): GrammarCodes {
  if (!html) return {};
  const starts: number[] = [];
  for (let i = html.indexOf(DICTIONARY_MARK); i >= 0; i = html.indexOf(DICTIONARY_MARK, i + 1)) starts.push(i);
  const segments =
    starts.length > 0 ? starts.map((s, k) => html.slice(s, starts[k + 1] ?? html.length)) : [html];
  const out: GrammarCodes = {};
  for (const seg of segments) {
    const codes = grammarCodesOf(seg);
    if (!out.noun && codes.noun) out.noun = codes.noun;
    if (!out.verb && codes.verb) out.verb = codes.verb;
    if (out.noun && out.verb) break;
  }
  return out;
}

const DICTIONARY_MARK = 'class="pr dictionary"';

/** 辞書1つ分の HTML から、見出し語の名詞・動詞の文法コードを集める。 */
function grammarCodesOf(seg: string): GrammarCodes {
  const found = { noun: new Set<string>(), verb: new Set<string>() };
  for (const m of seg.matchAll(GRAM_SPAN)) {
    const header = seg.lastIndexOf('pos-header', m.index);
    if (header < 0) continue;
    const ph = seg.lastIndexOf('phrase-block', m.index);
    if (ph > header && ph > seg.lastIndexOf('dsense', m.index)) continue;
    const pos = headwordPos(seg.slice(header, m.index));
    if (!pos) continue;
    const codes = m[1].replace(/<[^>]*>/g, ' ').match(/[A-Za-z]+/g) ?? [];
    for (const p of pos.split(', ')) {
      if (p !== 'noun' && p !== 'verb') continue;
      for (const c of codes) {
        if ((p === 'noun' && (c === 'C' || c === 'U')) || (p === 'verb' && (c === 'I' || c === 'T'))) {
          found[p].add(c);
        }
      }
    }
  }
  const join = (set: Set<string>, order: string[]): string | undefined =>
    set.size > 0 ? order.filter((c) => set.has(c)).join('/') : undefined;
  const out: GrammarCodes = {};
  const noun = join(found.noun, ['C', 'U']);
  const verb = join(found.verb, ['I', 'T']);
  if (noun) out.noun = noun;
  if (verb) out.verb = verb;
  return out;
}

/** pos-header から定義までの範囲で、見出し語の品詞を "adverb, adjective" の形で返す。派生語なら null。 */
function headwordPos(segment: string): string | null {
  const spans = [...segment.matchAll(POS_SPAN)];
  if (spans.length === 0) return null;
  if (!/class="hw[\s"]/.test(segment.slice(0, spans[0].index))) return null;
  return unique(spans.map((s) => s[1])).join(', ') || null;
}

/** 定義の HTML を1行の文にする（タグ・文字参照・余分な空白・末尾のコロンを処理）。 */
function cleanDefinition(raw: string): string {
  return decodeEntities(raw.replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s+,/g, ',')
    .trim()
    .replace(/\s*:$/, '')
    .trim();
}

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** HTML 文字参照（&#39; &#x27; &amp; など）を文字に戻す。知らないものはそのまま残す。 */
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code: string) => {
    const c = code.toLowerCase();
    if (c.startsWith('#')) {
      const n = c.startsWith('#x') ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
    }
    return NAMED_ENTITIES[c] ?? all;
  });
}

/**
 * Cambridge 英英ページ HTML から US 発音セクションの IPA と mp3 URL を抽出する。
 * 見出し語の品詞と定義も返す。
 * IPA と音源は同じ US セクション内から取得する。片方しかない場合も取得できた方は返す。
 * 音源 URL が相対パスなら絶対 URL 化する。
 *
 * MV3 service worker では DOMParser が信頼できないため、HTML を文字列のまま走査する。
 */
export function extractCambridgeWordInfo(html: string): WordInfo {
  if (!html) return { ipa: null, audioUrl: null };
  try {
    const pos = extractCambridgePartsOfSpeech(html);
    const definitions = extractCambridgeDefinitions(html);
    const grammar = extractCambridgeGrammar(html);
    const extras = (info: WordInfo): WordInfo => {
      const out = { ...withDefinitions(withPos(info, pos), definitions) };
      const inflections = unique([...html.matchAll(INFLECTION)].map((m) => cleanDefinition(m[1])));
      if (inflections.length > 0) out.inflections = inflections;
      return grammar.noun || grammar.verb ? { ...out, grammar } : out;
    };
    const us = extractSpanContents(html, US_SECTION);
    if (!us) return extras({ ipa: null, audioUrl: null });

    const ipa = extractSpanContents(us, spanOpening(['ipa', 'dipa']))?.replace(/<[^>]*>/g, '').trim() || null;
    const src = extractCambridgeMp3Src(us);
    const audioUrl = src ? absolutizeCambridgeUrl(src) : null;

    return extras({ ipa, audioUrl });
  } catch {
    return { ipa: null, audioUrl: null };
  }
}

/** 見出しの横の変化形（go の「past tense went」など）。 */
const INFLECTION = /<b\s+class="inf dinf"[^>]*>([\s\S]*?)<\/b>/gi;

function spanOpening(classes: string[]): RegExp {
  const lookaheads = classes.map((name) => `(?=(?:[^"]*\\s)?${name}(?:\\s|"))`).join('');
  return new RegExp(`<span\\s+class="${lookaheads}[^"]*"[^>]*>`, 'i');
}

/** US 発音セクションの開始タグ。 */
const US_SECTION = spanOpening(['us', 'dpron-i']);

function extractSpanContents(html: string, tag: RegExp): string | null {
  const opening = tag.exec(html);
  if (!opening) return null;
  const contents = html.slice(opening.index + opening[0].length);

  // US セクションも IPA も span が入れ子になるため、対応する閉じタグまでを取る。
  let depth = 1;
  for (const tag of contents.matchAll(/<(\/?)span\b[^>]*>/gi)) {
    depth += tag[1] ? -1 : 1;
    if (depth === 0) return contents.slice(0, tag.index);
  }
  return null;
}

function extractCambridgeMp3Src(block: string): string | null {
  // <source ... type="audio/mpeg" ... src="..."> の属性順入れ替えにも対応
  const ordered = block.match(/<source\s+type="audio\/mpeg"\s+src="([^"]+)"/i);
  if (ordered) return ordered[1];
  const reversed = block.match(/<source\s+src="([^"]+)"\s+type="audio\/mpeg"/i);
  return reversed ? reversed[1] : null;
}

/**
 * 表示用に IPA を `/.../` で囲む。Cambridge はスラッシュ無しで、dictionaryapi.dev は
 * もともと `/.../` 付きで返るため、まず両端のスラッシュと空白を剥がしてから 1 回だけ巻き直す。
 * 中身が空になる場合は空文字を返し、呼び出し側で非表示にできるようにする。
 */
export function formatIpaForDisplay(ipa: string): string {
  const stripped = ipa.trim().replace(/^\/+|\/+$/g, '').trim();
  return stripped ? `/${stripped}/` : '';
}

function absolutizeCambridgeUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  if (path.startsWith('/')) return `${CAMBRIDGE_BASE}${path}`;
  return `${CAMBRIDGE_BASE}/${path}`;
}
