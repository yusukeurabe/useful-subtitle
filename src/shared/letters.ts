/**
 * 英単語に使う文字（正規表現の [] の中に書く形）。英字に加え、voilà・café・naïve のような
 * アクセント付きの文字と、文字の後ろに分けて書かれたアクセント（NFD）を含む。× と ÷ は含めない。
 */
export const LETTERS = 'A-Za-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F\\u0300-\\u036F';

/** アクセントを外す（voilà → voila）。Cambridge のページの URL はアクセントなしの綴りになっている。 */
export function stripAccents(word: string): string {
  return word.normalize('NFD').replace(/[\u0300-\u036F]/g, '');
}
