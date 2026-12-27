import { describe, it, expect } from 'vitest';
import { restoreDroppedG } from '../src/shared/droppedG';
import { cambridgeUrl, dictionaryHeadword } from '../src/shared/dictionary';
import { buildExplanationPrompt } from '../src/shared/prompts';
import { tokenizeLine } from '../src/shared/tokenize';

const words = (line: string) => tokenizeLine(line).filter((t) => t.isWord).map((t) => t.text);
const ENTRY = 'https://dictionary.cambridge.org/us/dictionary/english/';

describe("in'（-ing の g を落とした形）", () => {
  it.each([
    ["traipsin'", 'traipsing'], ['traipsin’', 'traipsing'], ["GOIN'", 'going'], ["doin'", 'doing'],
    ["bein'", 'being'], ["tryin'", 'trying'], ["runnin'", 'running'], ["tellin'", 'telling'],
    ["nothin'", 'nothing'], ["somethin'", 'something'], ["darlin'", 'darling'], ["mornin'", 'morning'],
    ["good-lookin'", 'good-looking'], ["somethin's", 'something'], ['nothin', 'nothing'],
  ])('%s は %s で辞書を引き、リンクもそのページに向ける', (word, full) => {
    expect(dictionaryHeadword(word)).toBe(full);
    expect(cambridgeUrl(word)).toBe(ENTRY + full);
  });

  it.each(["ruin'", "cabin'", "begin'", "again'", "thin'", "in'", "win'", "drive-in'", "Kevin'", 'ruin', "cabin's", 'traipsin'])(
    '%s には g を補わない', (word) => expect(restoreDroppedG(word)).toBeNull(),
  );

  it("語末の ' を含めて1語にし、連結すると元の字幕に戻る", () => {
    for (const [line, expected] of [
      ["You're traipsin' around.", ["You're", "traipsin'", 'around']],
      ['Nothin’, man', ['Nothin’', 'man']],
      ["'Cause I'm goin' home", ['Cause', "I'm", "goin'", 'home']],
      ["He said 'I was runnin'' twice", ['He', 'said', 'I', 'was', "runnin'", 'twice']],
      ["'Goin' home'", ["Goin'", 'home']],
      ["Watch Singin' in the Rain", ['Watch', "Singin'", 'in', 'the', 'Rain']],
      ["GOIN' HOME", ["GOIN'", 'HOME']],
    ] as [string, string[]][]) {
      expect(words(line)).toEqual(expected);
      expect(tokenizeLine(line).map((t) => t.text).join('')).toBe(line);
    }
  });

  it('閉じ引用符は語に含めない', () => {
    expect(words("'near the cabin'")).toEqual(['near', 'the', 'cabin']);
    expect(words("'Come on in'")).toEqual(['Come', 'on', 'in']);
    expect(words("'I saw Kevin'")).toEqual(['I', 'saw', 'Kevin']);
    expect(words("'I saw Gwendolin' he said")).toEqual(['I', 'saw', 'Gwendolin', 'he', 'said']);
  });

  it('フレーズの検索でも g を補う', () => {
    expect(cambridgeUrl("goin' home")).toContain('q=going%20home');
  });

  it('AI には -ing の形について書かせ、短縮・所有格とは伝えない', () => {
    const { system, user } = buildExplanationPrompt("traipsin'", "You're traipsin' around.", 'ja');
    expect(system).toContain('"traipsing" の g を落とした');
    expect(system).not.toContain('短縮や所有格が付いた形');
    expect(user).toContain("traipsin'");
  });
});
