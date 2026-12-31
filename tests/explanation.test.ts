import { describe, it, expect } from 'vitest';
import { hasPlaceholderGloss, hasTranslationCommentary, parseExplanation, parseSentenceMeaning, stripVerbBaseLine } from '../src/shared/explanation';

describe('parseExplanation', () => {
  it('保存済みの応答の英語の定義に混ざった作業メモを出さない', () => {
    const def = (d: string) => parseExplanation(`V[T]: 辱める | ${d}\n説明: x`).senses[0].definition;
    const text = 'to make people stop respecting you or your family, team, etc. by doing something very bad';
    expect(def(`Cambridge候補[3]を用いる: ${text}`)).toBe(text);
    expect(def(`合う候補なし: ${text}`)).toBe(text);
    expect(def(`${text}（候補から）`)).toBe(text);
    expect(def('Cambridge候補を用いる')).toBeUndefined();
    expect(def('(of a person) to act badly')).toBe('(of a person) to act badly');
    expect(def('shame')).toBe('shame');
    expect(def('3')).toBeUndefined();
    expect(def('（３）')).toBeUndefined();
  });

  it('「原形: soil」の行を読み取り、品詞行・説明からは除く', () => {
    const r = parseExplanation('原形: soil\nV[T]: 汚す | to make something dirty\n説明: soil の過去形。');
    expect(r.verbBase).toBe('soil');
    expect(r.senses).toEqual([{ pos: 'V[T]', gloss: '汚す', definition: 'to make something dirty' }]);
    expect(r.explanation).toBe('soil の過去形。');
  });

  it('説明の中の「原形:」は読まず、原形の行が無ければ verbBase を付けない', () => {
    const r = parseExplanation('Adj.: 汚れた\n説明: ここは形容詞。\n原形: soil');
    expect(r.verbBase).toBeUndefined();
    expect(r.explanation).toBe('ここは形容詞。\n原形: soil');
  });

  it('説明ラベルが無いとき、余った英語の言い直し文・番号だけの行・[…] だけの行は説明に出さない', () => {
    const r = parseExplanation(
      'Pron.: それ | used as the subject of a verb\n[1]\n\nWait, that line breaks the required format. Let me correct it.\n\n\n\n[Pronoun row to re-output correctly]',
    );
    expect(r.senses).toEqual([{ pos: 'Pron.', gloss: 'それ', definition: 'used as the subject of a verb' }]);
    expect(r.explanation).toBe('');
  });

  it('「…」だけの訳語は品詞行として読まず、出力の形式についての文は説明に出さない', () => {
    const r = parseExplanation('adv: …\n品詞行の形式に従い、字幕の文脈を踏まえて出力します。');
    expect(r.senses).toEqual([]);
    expect(r.explanation).toBe('');
  });

  it('説明ラベルの中の出力の形式についての文だけを除き、意味の文は残す', () => {
    const r = parseExplanation('Adv.: 正面から\n説明: 品詞行の形式に従い出力します。ここでは正面衝突の意味。');
    expect(r.senses).toEqual([{ pos: 'Adv.', gloss: '正面から' }]);
    expect(r.explanation).toBe('ここでは正面衝突の意味。');
  });

  it('品詞でないラベルの日本語の行は説明に残す', () => {
    const r = parseExplanation('Adv.: 正面から\nNote: ここでは正面衝突の意味。');
    expect(r.explanation).toBe('Note: ここでは正面衝突の意味。');
  });

  it('「出力」という語の意味の説明は消さない', () => {
    const r = parseExplanation('N[C/U]: 出力・生産高\n説明: ここではデータを出力すること。');
    expect(r.explanation).toBe('ここではデータを出力すること。');
  });

  it('説明ラベルが無くても、日本語の余り行は説明として残す', () => {
    const r = parseExplanation('Pron.: それ\nWait, let me fix it.\nここでは前の話を指す。');
    expect(r.explanation).toBe('ここでは前の話を指す。');
  });

  it('parses per-POS lines into senses with explanation', () => {
    const r = parseExplanation('V[I/T]: 走る・運営する\nN[C]: 走ること・得点\n説明: 文脈ではこう。');
    expect(r.senses).toEqual([
      { pos: 'V[I/T]', gloss: '走る・運営する' },
      { pos: 'N[C]', gloss: '走ること・得点' },
    ]);
    expect(r.explanation).toBe('文脈ではこう。');
  });

  it('accepts full-width colons in POS and 説明 lines', () => {
    const r = parseExplanation('Adj.： 美しい\n説明： 説明文');
    expect(r.senses).toEqual([{ pos: 'Adj.', gloss: '美しい' }]);
    expect(r.explanation).toBe('説明文');
  });

  it('tolerates a leading bullet on POS lines', () => {
    const r = parseExplanation('- V[I]: 走る\n説明: x');
    expect(r.senses).toEqual([{ pos: 'V[I]', gloss: '走る' }]);
  });

  it('normalizes separators to ・ and caps each POS at 3', () => {
    const r = parseExplanation('N[C]: a、b,c／d\n説明: x');
    expect(r.senses).toEqual([{ pos: 'N[C]', gloss: 'a・b・c' }]);
  });

  it('keeps multi-line explanation', () => {
    const r = parseExplanation('V[I]: 走る\n説明: 行1\n行2');
    expect(r.explanation).toBe('行1\n行2');
  });

  it('falls back to a single POS-less sense for a phrase 訳 line', () => {
    const r = parseExplanation('訳: 幸運を祈る\n説明: 舞台前のイディオム。');
    expect(r.senses).toEqual([{ pos: null, gloss: '幸運を祈る' }]);
    expect(r.explanation).toBe('舞台前のイディオム。');
  });

  it('accepts the 訳語 label variant for phrases', () => {
    expect(parseExplanation('訳語: 言語\n説明: x').senses).toEqual([{ pos: null, gloss: '言語' }]);
  });

  it('returns no senses when only 説明 is present', () => {
    const r = parseExplanation('説明: ただの説明');
    expect(r.senses).toEqual([]);
    expect(r.explanation).toBe('ただの説明');
  });

  it('falls back to whole text when no labels (old cache)', () => {
    const r = parseExplanation('これは普通の説明文です。');
    expect(r.senses).toEqual([]);
    expect(r.explanation).toBe('これは普通の説明文です。');
  });

  it('uses remainder as explanation when 説明 missing but POS present', () => {
    const r = parseExplanation('V[I]: 走る\nラベルなしの説明');
    expect(r.senses).toEqual([{ pos: 'V[I]', gloss: '走る' }]);
    expect(r.explanation).toBe('ラベルなしの説明');
  });

  it('drops POS lines whose gloss is empty', () => {
    const r = parseExplanation('N[C]:\n説明: x');
    expect(r.senses).toEqual([]);
    expect(r.explanation).toBe('x');
  });

  it('drops an exact duplicate POS line the LLM repeated', () => {
    const r = parseExplanation('Adv.: その時・それから・そして\nAdv.: その時・それから・そして\n説明: x');
    expect(r.senses).toEqual([{ pos: 'Adv.', gloss: 'その時・それから・そして' }]);
  });

  it('merges repeated POS lines into one, keeping unique glosses up to 3', () => {
    const r = parseExplanation('Adv.: その時・それから\nAdj.: 当時の\nAdv.: それから・次に・さらに\n説明: x');
    expect(r.senses).toEqual([
      { pos: 'Adv.', gloss: 'その時・それから・次に' },
      { pos: 'Adj.', gloss: '当時の' },
    ]);
  });

  it('splits an English definition after | from the Japanese gloss', () => {
    const r = parseExplanation(
      'V[I/T]: 走る・運営する | to move quickly on foot\nN[C]: 走ること｜an act of running\n説明: x',
    );
    expect(r.senses).toEqual([
      { pos: 'V[I/T]', gloss: '走る・運営する', definition: 'to move quickly on foot' },
      { pos: 'N[C]', gloss: '走ること', definition: 'an act of running' },
    ]);
  });

  it('keeps slashes in the English definition (not treated as gloss separators)', () => {
    const r = parseExplanation('N[C]: 入力 | data and/or commands put into a computer\n説明: x');
    expect(r.senses).toEqual([
      { pos: 'N[C]', gloss: '入力', definition: 'data and/or commands put into a computer' },
    ]);
  });

  it('keeps the first English definition when a POS line is repeated', () => {
    const r = parseExplanation('Adv.: その時 | at that time\nAdv.: それから | after that\n説明: x');
    expect(r.senses).toEqual([
      { pos: 'Adv.', gloss: 'その時・それから', definition: 'at that time' },
    ]);
  });

  it('splits an English definition on a phrase 訳 line', () => {
    const r = parseExplanation('訳: 幸運を祈る | used to wish someone good luck\n説明: x');
    expect(r.senses).toEqual([
      { pos: null, gloss: '幸運を祈る', definition: 'used to wish someone good luck' },
    ]);
  });

  it('returns empty for blank input', () => {
    const r = parseExplanation('   ');
    expect(r.senses).toEqual([]);
    expect(r.explanation).toBe('');
  });

  // 実際に Brave で incremental の意味が出なかったときの応答（品詞が日本語名だった）。
  it('maps a Japanese POS name (形容詞) to its code instead of dropping the line', () => {
    const r = parseExplanation(
      '形容詞: 増分の・追加の | Increasing by a small, additional amount added to something that already exists.\n' +
        '説明: ここでは「年間30兆ドルの増分」という意味です。',
    );
    expect(r.senses).toEqual([
      {
        pos: 'Adj.',
        gloss: '増分の・追加の',
        definition: 'Increasing by a small, additional amount added to something that already exists.',
      },
    ]);
    expect(r.explanation).toBe('ここでは「年間30兆ドルの増分」という意味です。');
  });

  it.each([
    ['名詞', 'N'],
    ['可算名詞', 'N[C]'],
    ['不可算名詞', 'N[U]'],
    ['動詞', 'V'],
    ['自動詞', 'V[I]'],
    ['他動詞', 'V[T]'],
    ['副詞', 'Adv.'],
    ['代名詞', 'Pron.'],
    ['前置詞', 'Prep.'],
    ['接続詞', 'Conj.'],
    ['限定詞', 'Det.'],
    ['間投詞', 'Int.'],
    ['感動詞', 'Int.'],
  ])('maps the Japanese POS name %s to %s', (name, code) => {
    expect(parseExplanation(`${name}: 訳 | def\n説明: x`).senses).toEqual([
      { pos: code, gloss: '訳', definition: 'def' },
    ]);
  });

  it.each([
    ['Adjective', 'Adj.'],
    ['noun', 'N'],
    ['Verb', 'V'],
    ['Adverb', 'Adv.'],
  ])('maps the spelled-out English POS name %s to %s', (name, code) => {
    expect(parseExplanation(`${name}: 訳\n説明: x`).senses).toEqual([{ pos: code, gloss: '訳' }]);
  });

  it('accepts a code followed by a parenthesized Japanese name', () => {
    expect(parseExplanation('Adj.（形容詞）: 増分の\n説明: x').senses).toEqual([
      { pos: 'Adj.', gloss: '増分の' },
    ]);
    expect(parseExplanation('Adj. (形容詞): 増分の\n説明: x').senses).toEqual([
      { pos: 'Adj.', gloss: '増分の' },
    ]);
  });

  it('accepts a markdown-bolded POS code', () => {
    expect(parseExplanation('**Adj.**: 増分の\n説明: x').senses).toEqual([
      { pos: 'Adj.', gloss: '増分の' },
    ]);
  });

  it('keeps an unrecognized label line with | as a sense rather than dropping the meaning', () => {
    expect(parseExplanation('助動詞: 〜できる | used to say that something is possible\n説明: x').senses).toEqual([
      { pos: '助動詞', gloss: '〜できる', definition: 'used to say that something is possible' },
    ]);
  });

  it('keeps an unlabeled "gloss | definition" line as a POS-less sense', () => {
    expect(parseExplanation('増分の | added to something\n説明: x').senses).toEqual([
      { pos: null, gloss: '増分の', definition: 'added to something' },
    ]);
  });

  it('does not treat unknown non-POS labels without | as senses', () => {
    const r = parseExplanation('例: an incremental increase\n説明: x');
    expect(r.senses).toEqual([]);
  });

  // distillation で、AI が考えた過程と品詞行を1行にまとめて返し、考えた過程が訳語として表示された。
  it('drops reasoning written before the POS code on the same line', () => {
    const r = parseExplanation(
      '名詞として辞書にある品詞は noun のみ。候補 [1] は蒸留・[2] は要約・要点の抽出。文脈では「all the worst problems の要約」なので N[U]: 蒸留・抽出・要約 | the process of distilling\n説明: 文脈ではこう。',
    );
    expect(r.senses).toEqual([{ pos: 'N[U]', gloss: '蒸留・抽出・要約', definition: 'the process of distilling' }]);
    expect(r.explanation).toBe('文脈ではこう。');
  });

  it('never shows a reasoning sentence as a gloss', () => {
    const r = parseExplanation(
      '名詞として辞書にある品詞は noun のみ。候補 [1] は蒸留・[2] は要約。文脈では要約の意味 | the process of distilling\n説明: 文脈ではこう。',
    );
    expect(r.senses).toEqual([]);
    expect(r.explanation).toBe('文脈ではこう。');
  });

  // ward で、AI が「ward: noun (N[C]) — …, so I'll give one line for it.」と考えた過程を書き、
  // 英単語のラベル ward が品詞コードとして通って、過程の文が1行目の訳語に出た。
  it('does not treat an English word label (the headword) as a POS code', () => {
    const r = parseExplanation(
      "ward: noun (N[C]) — the word here is used as a noun, so I'll give one line for it.\n" +
        'N[C]: 病棟・病室 | one of the parts or large rooms into which a hospital is divided\n' +
        '説明: 文脈ではこう。',
    );
    expect(r.senses).toEqual([
      { pos: 'N[C]', gloss: '病棟・病室', definition: 'one of the parts or large rooms into which a hospital is divided' },
    ]);
    expect(r.explanation).toBe('文脈ではこう。');
  });

  it('does not treat an English word label as a POS code even without 説明', () => {
    const r = parseExplanation("Note: I'll keep it short.\nN[C]: 病棟 | a room in a hospital");
    expect(r.senses).toEqual([{ pos: 'N[C]', gloss: '病棟', definition: 'a room in a hospital' }]);
    expect(r.explanation).toBe('');
  });

  it('ignores reasoning lines placed before the POS lines', () => {
    const r = parseExplanation(
      '名詞として辞書にある品詞は noun のみ。候補 [2] が文脈に合う。\nN[U]: 蒸留・要約 | the process of distilling\n説明: 文脈ではこう。',
    );
    expect(r.senses).toEqual([{ pos: 'N[U]', gloss: '蒸留・要約', definition: 'the process of distilling' }]);
    expect(r.explanation).toBe('文脈ではこう。');
  });
});

describe('parseSentenceMeaning', () => {
  it('splits 訳/説明 into translation and explanation', () => {
    const r = parseSentenceMeaning('訳: ずっと電話しようと思ってた\n説明: have been doing の継続。');
    expect(r.translation).toBe('ずっと電話しようと思ってた');
    expect(r.explanation).toBe('have been doing の継続。');
  });

  it('accepts full-width colons', () => {
    const r = parseSentenceMeaning('訳： こんにちは\n説明： あいさつ');
    expect(r.translation).toBe('こんにちは');
    expect(r.explanation).toBe('あいさつ');
  });

  it('keeps the full translation including 読点 (does not truncate like gloss)', () => {
    const r = parseSentenceMeaning('訳: 彼は、走って、逃げた\n説明: x');
    expect(r.translation).toBe('彼は、走って、逃げた');
  });

  it('keeps multi-line explanation', () => {
    expect(parseSentenceMeaning('訳: a\n説明: 行1\n行2').explanation).toBe('行1\n行2');
  });

  it('uses remainder as explanation when 説明 missing but 訳 present', () => {
    const r = parseSentenceMeaning('訳: 走る\nラベルなしの説明');
    expect(r.translation).toBe('走る');
    expect(r.explanation).toBe('ラベルなしの説明');
  });

  it('falls back to whole text when no labels', () => {
    const r = parseSentenceMeaning('ただの説明文。');
    expect(r.translation).toBe('');
    expect(r.explanation).toBe('ただの説明文。');
  });

  it('returns empty fields for blank input', () => {
    const r = parseSentenceMeaning('   ');
    expect(r.translation).toBe('');
    expect(r.explanation).toBe('');
  });
});

describe('stripVerbBaseLine のアクセント付きの原形', () => {
  it('「原形: sauté」を読み取る', () => {
    expect(stripVerbBaseLine('原形: sauté\nV[T]: 炒める')).toEqual({ text: 'V[T]: 炒める', verbBase: 'sauté' });
  });
});

describe('説明が先の応答', () => {
  it('和訳を解説に混ぜず、それぞれに分ける', () => {
    expect(parseSentenceMeaning('説明: 関係を問う表現。\n2行目。\n訳: あなたにとって、私の夫はどんな存在だったの？')).toEqual({
      translation: 'あなたにとって、私の夫はどんな存在だったの？',
      explanation: '関係を問う表現。\n2行目。',
    });
  });

  it('説明の中に「訳:」で始まる行があっても、最後の行を和訳とする', () => {
    expect(parseSentenceMeaning('説明: 直訳は次のとおり。\n訳: 直訳\n訳: 自然な和訳').translation).toBe('自然な和訳');
  });

  it('説明に混ざった和訳以外の文章も見つける', () => {
    expect(hasTranslationCommentary('説明: 解説。\n訳: 「走る」という意味です。', 'Run.')).toBe(true);
  });
});

describe('和訳の欄に混ざった説明', () => {
  const src = 'the operatives who run those investigations';
  const ja = 'それらの捜査を行う工作員たちは';

  it.each([
    [`前後の字幕とつなげると、「${ja}」という意味になります。`, ja],
    [`「operatives」は工作員で、「${ja}」という意味です。`, ja],
    [`前の字幕に続き、「彼は「${ja}」と言った」という意味になる。`, `彼は「${ja}」と言った`],
    [`${ja}（次の字幕に続く）`, ja],
    [`${ja}。前の字幕から続く文です。`, `${ja}。`],
  ])('和訳だけを残す: %s', (line, expected) => {
    const raw = `訳: ${line}\n説明: 解説。`;
    expect(hasTranslationCommentary(raw, src)).toBe(true);
    expect(parseSentenceMeaning(raw, src)).toEqual({ translation: expected, explanation: '解説。' });
  });

  it('和訳が残らなければ、和訳としては出さず解説に回す', () => {
    expect(parseSentenceMeaning('訳: 前後の字幕と続く文です。\n説明: 解説。', src)).toEqual({
      translation: '',
      explanation: '前後の字幕と続く文です。\n解説。',
    });
  });

  it.each([
    [ja, src],
    ['彼は「行こう」と言った。', "He said, 'Let's go.'"],
    ['「自由」という意味です。', 'It means freedom.'],
    ['字幕をつけて。', 'Turn on the subtitles.'],
  ])('本物の和訳は変えない: %s', (line, source) => {
    const raw = `訳: ${line}\n説明: 前後の字幕と続く。`;
    expect(hasTranslationCommentary(raw, source)).toBe(false);
    expect(parseSentenceMeaning(raw, source).translation).toBe(line);
  });
});

describe('訳語の代わりの「該当なし」', () => {
  it.each(['該当なし', '（該当なし）', '該当なし（この文では名詞）', '該当なし | to prevent something', '該当する訳なし', '該当なし。', 'N/A'])(
    '「%s」は訳語として出さず、説明は残す',
    (gloss) => {
      const raw = `V[T]: ${gloss}\n説明: 名詞として使われている。`;
      expect(parseExplanation(raw)).toEqual({ senses: [], explanation: '名詞として使われている。' });
      expect(hasPlaceholderGloss(raw)).toBe(true);
    },
  );

  it('ほかの品詞の行は残す（1行にまとめて書かれたときも）', () => {
    const senses = [{ pos: 'N[C]', gloss: 'かご' }];
    expect(parseExplanation('V[T]: 該当なし\nN[C]: かご\n説明: 文。').senses).toEqual(senses);
    expect(parseExplanation('V[T]: 該当なし N[C]: かご\n説明: 文。').senses).toEqual(senses);
  });

  it('本物の訳語と、説明の中の「該当なし」は対象にしない', () => {
    for (const raw of ['Adj.: 該当しない・適用できない\n説明: 文。', 'Pron.: なし・誰も〜ない\n説明: 該当なし: の意味。']) {
      expect(hasPlaceholderGloss(raw)).toBe(false);
      expect(parseExplanation(raw).senses).toHaveLength(1);
    }
  });
});
