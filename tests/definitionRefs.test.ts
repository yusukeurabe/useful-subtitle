import { describe, it, expect } from 'vitest';
import { applyGrammarCodes, numberDefinitions, resolveDefinitionRefs, hasUnresolvedNumber } from '../src/shared/definitionRefs';

const GROUPS = [
  { pos: 'adjective', defs: ['in a series of amounts', 'happening gradually, in a series of small amounts'] },
  { pos: 'noun', defs: ['an amount added'] },
];

describe('numberDefinitions', () => {
  it('品詞をまたいで 1 から通し番号を振る', () => {
    expect(numberDefinitions(GROUPS)).toEqual([
      { n: 1, pos: 'adjective', text: 'in a series of amounts' },
      { n: 2, pos: 'adjective', text: 'happening gradually, in a series of small amounts' },
      { n: 3, pos: 'noun', text: 'an amount added' },
    ]);
  });

  it('定義が無ければ空配列', () => {
    expect(numberDefinitions(undefined)).toEqual([]);
    expect(numberDefinitions([])).toEqual([]);
  });
});

describe('resolveDefinitionRefs', () => {
  const candidates = numberDefinitions(GROUPS);

  it('品詞行の [番号] を候補の原文に置き換える', () => {
    expect(resolveDefinitionRefs('Adj.: 増分の・追加の | [2]\n説明: x', candidates)).toBe(
      'Adj.: 増分の・追加の | happening gradually, in a series of small amounts\n説明: x',
    );
  });

  it('全角の縦棒・全角の括弧・括弧内の空白も受け付ける', () => {
    expect(resolveDefinitionRefs('N[C]: 増分｜［ 3 ］', candidates)).toBe('N[C]: 増分 | an amount added');
  });

  it('全角数字の番号も受け付ける', () => {
    expect(resolveDefinitionRefs('N[C]: 増分 | ［３］', candidates)).toBe('N[C]: 増分 | an amount added');
  });

  it('複数の番号を並べたときは最初の番号を使う', () => {
    const expected = 'Adj.: 増分の | in a series of amounts';
    expect(resolveDefinitionRefs('Adj.: 増分の | [1, 3]', candidates)).toBe(expected);
    expect(resolveDefinitionRefs('Adj.: 増分の | [1,3]', candidates)).toBe(expected);
    expect(resolveDefinitionRefs('Adj.: 増分の | [1・3]', candidates)).toBe(expected);
  });

  it('改行が CRLF でも行ごとに置き換える', () => {
    expect(resolveDefinitionRefs('Adj.: 増分の・追加の | [2]\r\n説明: x', candidates)).toBe(
      'Adj.: 増分の・追加の | happening gradually, in a series of small amounts\n説明: x',
    );
  });

  it('番号の後ろに AI が文を書き足していても原文にそろえる', () => {
    expect(resolveDefinitionRefs('Adj.: 増分の | [2] happening gradually', candidates)).toBe(
      'Adj.: 増分の | happening gradually, in a series of small amounts',
    );
  });

  it('存在しない番号なら英語の部分を取り除いて日本語訳だけ残す', () => {
    expect(resolveDefinitionRefs('Adj.: 増分の | [9]\n説明: x', candidates)).toBe('Adj.: 増分の\n説明: x');
  });

  it('存在しない番号でも後ろに文があればその文を残す', () => {
    expect(resolveDefinitionRefs('Adj.: 増分の | [9] added bit by bit', candidates)).toBe(
      'Adj.: 増分の | added bit by bit',
    );
  });

  it('AI が自分で書いた定義と、番号の無い行はそのまま残す', () => {
    const raw = 'Adj.: 増分の | increasing little by little\n説明: [2] は使わない';
    expect(resolveDefinitionRefs(raw, candidates)).toBe(raw);
  });

  it('品詞の違う候補の番号なら、その定義を付けない（bust の動詞に名詞の a failure が付いた）', () => {
    const bust = numberDefinitions([
      { pos: 'noun', defs: ['a failure'] },
      { pos: 'verb', defs: ['to break something'] },
    ]);
    expect(resolveDefinitionRefs('V[T]: 失敗する・破産する・壊す | [1]\nN[C]: 失敗 | [1]\n説明: x', bust)).toBe(
      'V[T]: 失敗する・破産する・壊す\nN[C]: 失敗 | a failure\n説明: x',
    );
    // 番号の後ろに書き足された文も、違う品詞の定義の写しなので使わない。
    expect(resolveDefinitionRefs('動詞: 失敗する | [1] a failure', bust)).toBe('動詞: 失敗する');
    expect(resolveDefinitionRefs('V[T]: 壊す | [2]', bust)).toBe('V[T]: 壊す | to break something');
  });

  it('原形を添えた品詞・複数の品詞・細かい品詞名も、同じ品詞とみなす', () => {
    const c = numberDefinitions([
      { pos: 'verb (soil)', defs: ['to make something dirty'] },
      { pos: 'adverb, adjective', defs: ['in or to this place'] },
      { pos: 'modal verb', defs: ['used to express possibility'] },
      { pos: 'plural noun', defs: ['things'] },
      { pos: 'exclamation', defs: ['used to express surprise'] },
      { pos: 'number', defs: ['the number 2'] },
    ]);
    const refs = ['V[T]: 汚す | [1]', 'Adj.: ここの | [2]', 'Adv.: ここに | [2]', 'V: かもしれない | [3]', 'N[C]: 物 | [4]', 'Int.: わあ | [5]', 'Det.: 2つの | [6]'];
    for (const line of refs) expect(resolveDefinitionRefs(line, c)).toMatch(/ \| [a-z]/);
  });

  it('番号の前に作業メモが付いていても原文だけにする（disgrace で「Cambridge候補[3]を用いる:」が出た）', () => {
    const c = numberDefinitions([
      { pos: 'noun', defs: ['embarrassment and loss of respect'] },
      { pos: 'verb', defs: ['to make people stop respecting you'] },
    ]);
    const expected = 'V[T]: 辱める | to make people stop respecting you';
    for (const note of [
      'Cambridge候補[2]を用いる: to make people stop respecting you',
      'Cambridge候補[2]を用いる',
      '候補2を使用: to make people stop',
      'Using Cambridge candidate [2]: to make people stop',
      'to make people stop (候補［２］)',
    ]) {
      expect(resolveDefinitionRefs(`V[T]: 辱める | ${note}`, c)).toBe(expected);
    }
    expect(resolveDefinitionRefs('V[T]: 辱める | 候補[1]を用いる: embarrassment', c)).toBe('V[T]: 辱める');
    expect(resolveDefinitionRefs('V[T]: 辱める | 候補[1]は合わないため: to bring shame on', c)).toBe('V[T]: 辱める | to bring shame on');
    const expl = '説明: a | 候補[2]の話';
    expect(resolveDefinitionRefs(expl, c)).toBe(expl);
  });

  it('角括弧の無い番号も原文にする（pickle で「3」がそのまま出た）', () => {
    const c = numberDefinitions([
      { pos: 'noun', defs: ['a small cucumber', 'a type of sauce', 'a difficult situation'] },
      { pos: 'verb', defs: ['to preserve food in vinegar'] },
    ]);
    for (const ref of ['3', '３', '(3)', '（3）', '3.', '#3', '3, 1', '3: a hard situation', '3. a hard situation']) {
      expect(resolveDefinitionRefs(`N[C/U]: 苦境・窮地 | ${ref}`, c)).toBe('N[C/U]: 苦境・窮地 | a difficult situation');
    }
    expect(resolveDefinitionRefs('N[C/U]: 苦境 | 9', c)).toBe('N[C/U]: 苦境');
    expect(resolveDefinitionRefs('N[C/U]: 苦境 | 4', c)).toBe('N[C/U]: 苦境');
    for (const line of ['N[C]: 三人組 | 3 people who do something together', 'N[C]: 長さ | 3.5 metres of cloth', '説明: a | 3']) {
      expect(resolveDefinitionRefs(line, c)).toBe(line);
    }
  });

  it('番号のまま残った応答を見分ける（説明行は見ない）', () => {
    expect(hasUnresolvedNumber('N[C/U]: 苦境 | 3\n説明: x')).toBe(true);
    expect(hasUnresolvedNumber('N[C/U]: 苦境 | a difficult situation\n説明: x | 3')).toBe(false);
    expect(hasUnresolvedNumber('N[C]: 三人組 | 3 people\n説明: x')).toBe(false);
  });

  it('候補が無ければ何もしない', () => {
    expect(resolveDefinitionRefs('Adj.: 増分の | [2]', [])).toBe('Adj.: 増分の | [2]');
  });
});

describe('applyGrammarCodes', () => {
  const grammar = { noun: 'C/U', verb: 'I/T' };

  it('名詞・動詞の品詞コードを Cambridge のコードに差し替える', () => {
    expect(applyGrammarCodes('V[I]: 走る | x\nN[C]: 走り | y\nAdj.: 速い | z\n説明: N[C]: のまま', grammar)).toBe(
      'V[I/T]: 走る | x\nN[C/U]: 走り | y\nAdj.: 速い | z\n説明: N[C]: のまま',
    );
  });

  it('コードの無い N・V や日本語名・英語名の行にもコードを付ける', () => {
    expect(applyGrammarCodes('N: 水 | a\n動詞： 水をやる | b\n- noun: 水 | c', grammar)).toBe(
      'N[C/U]: 水 | a\nV[I/T]： 水をやる | b\n- N[C/U]: 水 | c',
    );
  });

  it('考えた過程の後ろに続く品詞コードも差し替える', () => {
    expect(applyGrammarCodes('辞書は noun のみ。なので N[C]: 蒸留 | x', { noun: 'U' })).toBe(
      '辞書は noun のみ。なので N[U]: 蒸留 | x',
    );
  });

  it('Cambridge にコードの無い品詞・grammar が無いときは変えない', () => {
    expect(applyGrammarCodes('V[T]: 見る | x\nN[C]: 見ること | y', { noun: 'C' })).toBe('V[T]: 見る | x\nN[C]: 見ること | y');
    expect(applyGrammarCodes('N[C]: x', undefined)).toBe('N[C]: x');
    expect(applyGrammarCodes('N[C]: x', {})).toBe('N[C]: x');
  });
});
