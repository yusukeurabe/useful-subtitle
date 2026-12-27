import { hasDroppedGApostrophe } from './droppedG';
import { LETTERS } from './letters';

export interface Token {
  text: string;
  /** クリックで意味を引ける「単語」なら true。空白・記号は false。 */
  isWord: boolean;
}

// 英単語（voilà などアクセント付きの文字と、内部のアポストロフィ・ハイフン・& を含む。例: don't, well-known, R&D, AT&T）。
// & は前後が英字で挟まれているときだけ語の一部にする（"rock & roll" の & は区切り）。
// ドット区切りの略語（例: o.r., U.S., e.g., a.k.a., Ph.D.）も1語にする。末尾のドットも語に含める。
// 文末の「end.Next」のような句読点の打ち間違いを巻き込まないよう、各区切りは英字1〜2文字に限る。
const DOTTED_RE = String.raw`(?<![${LETTERS}])(?:[A-Za-z]{1,2}\.)+[A-Za-z]{1,2}\.?(?![${LETTERS}])`;
const PLAIN_RE = String.raw`[${LETTERS}]+(?:['’\-&][${LETTERS}]+)*`;
const WORD_RE = new RegExp(`${DOTTED_RE}|${PLAIN_RE}`, 'g');

// 語末の ' は、-ing の g を落とした形（traipsin'）のときだけ語に含める（それ以外は閉じ引用符とみなす）。

/**
 * 字幕一文を「単語」と「それ以外（空白・記号）」のトークン列に分解する。
 * tokens を text 連結すると必ず元の文字列に戻る（描画時に欠落させないため）。
 */
export function tokenizeLine(line: string): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  for (const m of line.matchAll(WORD_RE)) {
    const start = m.index;
    if (start > last) tokens.push({ text: line.slice(last, start), isWord: false });
    last = start + m[0].length;
    if (hasDroppedGApostrophe(line, start, last)) last++;
    tokens.push({ text: line.slice(start, last), isWord: true });
  }
  if (last < line.length) tokens.push({ text: line.slice(last), isWord: false });
  return tokens;
}
