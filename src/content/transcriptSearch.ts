/** 字幕履歴の検索。1 件の一致（行番号と、その行の英文内の位置 [start, end)）。 */
export interface SearchMatch {
  row: number;
  start: number;
  end: number;
}

/** 比べる前にそろえる文字。曲がった引用符は ' に、NBSP・改行・タブは普通のスペースにする（どれも 1 文字→1 文字）。 */
const FOLD: Readonly<Record<string, string>> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u00a0': ' ',
  '\n': ' ',
  '\r': ' ',
  '\t': ' ',
};

/**
 * 文字数（UTF-16 の長さ）が変わらないように 1 文字ずつ小文字化し、引用符と空白をそろえる。
 * 字幕は ’ や NBSP・改行を含むことがあるが、ユーザーは ' と普通のスペースで打つため。
 * 長さが変わる文字（İ など）はそのまま残し、元の文字列と位置がずれないようにする。
 */
function lowerSameLength(text: string): string {
  let out = '';
  for (const c of text.split('')) {
    const f = FOLD[c];
    if (f !== undefined) {
      out += f;
      continue;
    }
    const l = c.toLowerCase();
    out += l.length === 1 ? l : c;
  }
  return out;
}

/** 各行の英文から、検索語の大文字小文字を区別しない部分一致を上の行から順に返す。 */
export function findMatches(texts: readonly string[], query: string): SearchMatch[] {
  const q = lowerSameLength(query.trim());
  if (!q) return [];
  const out: SearchMatch[] = [];
  texts.forEach((text, row) => {
    const lower = lowerSameLength(text);
    let i = lower.indexOf(q);
    while (i !== -1) {
      out.push({ row, start: i, end: i + q.length });
      i = lower.indexOf(q, i + q.length);
    }
  });
  return out;
}

/** 一致の番号を dir 方向へ 1 つ進める（端では反対の端へ回る）。未選択(-1)は次＝先頭・前＝末尾。0 件は -1。 */
export function stepMatch(index: number, count: number, dir: 1 | -1): number {
  if (count <= 0) return -1;
  if (index < 0 || index >= count) return dir === 1 ? 0 : count - 1;
  return (index + dir + count) % count;
}
