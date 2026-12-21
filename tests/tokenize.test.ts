import { describe, it, expect } from 'vitest';
import { tokenizeLine } from '../src/shared/tokenize';

const text = (line: string) => tokenizeLine(line).map((t) => t.text).join('');
const words = (line: string) =>
  tokenizeLine(line).filter((t) => t.isWord).map((t) => t.text);

describe('tokenizeLine', () => {
  it('returns an empty array for an empty string', () => {
    expect(tokenizeLine('')).toEqual([]);
  });

  it('preserves the original text when tokens are concatenated', () => {
    for (const line of ['Hello world', '  Wait... really?', 'A B  C', "It's me, Mario!"]) {
      expect(text(line)).toBe(line);
    }
  });

  it('splits words from the spaces between them', () => {
    expect(tokenizeLine('Hello world')).toEqual([
      { text: 'Hello', isWord: true },
      { text: ' ', isWord: false },
      { text: 'world', isWord: true },
    ]);
  });

  it('keeps an internal apostrophe inside a single word', () => {
    expect(words("I don't know")).toEqual(['I', "don't", 'know']);
  });

  it('keeps a hyphenated compound as a single word', () => {
    expect(words('a well-known fact')).toEqual(['a', 'well-known', 'fact']);
  });

  it('keeps an ampersand abbreviation as a single word', () => {
    expect(words('Our R&D team')).toEqual(['Our', 'R&D', 'team']);
    expect(words('AT&T and Q&A')).toEqual(['AT&T', 'and', 'Q&A']);
  });

  it('keeps a dot-separated abbreviation as a single word', () => {
    expect(words('Get to the o.r. now')).toEqual(['Get', 'to', 'the', 'o.r.', 'now']);
    expect(words('Back in the U.S.')).toEqual(['Back', 'in', 'the', 'U.S.']);
    expect(words('fruit, e.g. apples')).toEqual(['fruit', 'e.g.', 'apples']);
    expect(words('Jim, a.k.a. the boss, has a Ph.D.')).toEqual(['Jim', 'a.k.a.', 'the', 'boss', 'has', 'a', 'Ph.D.']);
    expect(words('at 9 a.m.')).toEqual(['at', 'a.m.']);
    expect(words('the U.S.A')).toEqual(['the', 'U.S.A']);
    expect(text('Get to the o.r. now.')).toBe('Get to the o.r. now.');
  });

  it('does not join ordinary words around a dot', () => {
    expect(words('Mr. Smith')).toEqual(['Mr', 'Smith']);
    expect(words('I said no.Then I left.')).toEqual(['I', 'said', 'no', 'Then', 'I', 'left']);
    expect(words('the end.Now')).toEqual(['the', 'end', 'Now']);
    expect(words('Wait... no')).toEqual(['Wait', 'no']);
  });

  it('treats a spaced ampersand as a separator', () => {
    expect(words('rock & roll')).toEqual(['rock', 'roll']);
    expect(words('R& D')).toEqual(['R', 'D']);
  });

  it('treats punctuation as non-word tokens', () => {
    expect(tokenizeLine('Hi, there!')).toEqual([
      { text: 'Hi', isWord: true },
      { text: ', ', isWord: false },
      { text: 'there', isWord: true },
      { text: '!', isWord: false },
    ]);
  });
});

describe('アクセント付きの語', () => {
  it('アクセント付きの文字も語の一部にする', () => {
    expect(words('And voilà! Done.')).toEqual(['And', 'voilà', 'Done']);
    expect(words("VOILÀ, my fiancée's naïve café-owner")).toEqual(['VOILÀ', 'my', "fiancée's", 'naïve', 'café-owner']);
    expect(words('Éclairs à la carte')).toEqual(['Éclairs', 'à', 'la', 'carte']);
  });

  it('文字とアクセントが分かれた表記（NFD）でも1語にし、元の文字列に戻せる', () => {
    const line = 'And voilà!'.normalize('NFD');
    expect(words(line)).toEqual(['And', 'voilà'.normalize('NFD')]);
    expect(text(line)).toBe(line);
  });

  it('×・÷ は語にしない', () => {
    expect(words('two×three÷four')).toEqual(['two', 'three', 'four']);
  });
});
