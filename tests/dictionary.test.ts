import { describe, it, expect } from 'vitest';
import {
  normalizeWord,
  dictionaryHeadword,
  cambridgeRedirectTarget,
  isRelatedHeadword,
  inflectionBaseCandidates,
  verbBaseCandidates,
  isInflectionBase,
  breaksDoubling,
  isAmbiguousStem,
  isSingleWord,
  cambridgeUrl,
  extractWordInfo,
  extractCambridgeWordInfo,
  extractCambridgePartsOfSpeech,
  extractCambridgeDefinitions,
  extractCambridgeGrammar,
  formatIpaForDisplay,
} from '../src/shared/dictionary';

describe('normalizeWord', () => {
  it('trims and lowercases', () => {
    expect(normalizeWord('  Hello  ')).toBe('hello');
  });
  it('strips surrounding punctuation but keeps inner apostrophe', () => {
    expect(normalizeWord('"don\'t,"')).toBe("don't");
  });
  it('keeps inner hyphen', () => {
    expect(normalizeWord('well-known.')).toBe('well-known');
  });
  it('collapses inner whitespace for phrases', () => {
    expect(normalizeWord('break   a  leg')).toBe('break a leg');
  });
  it('returns empty string for punctuation only', () => {
    expect(normalizeWord('—')).toBe('');
  });
});

describe('isSingleWord', () => {
  it('true for a single word', () => {
    expect(isSingleWord('Resilient')).toBe(true);
  });
  it('true for hyphenated / contraction', () => {
    expect(isSingleWord("don't")).toBe(true);
    expect(isSingleWord('well-known')).toBe(true);
  });
  it('true for an ampersand abbreviation like R&D', () => {
    expect(normalizeWord('R&D,')).toBe('r&d');
    expect(isSingleWord('R&D')).toBe(true);
  });
  it('false for a phrase', () => {
    expect(isSingleWord('break a leg')).toBe(false);
  });
  it('false for empty / punctuation', () => {
    expect(isSingleWord('   ')).toBe(false);
    expect(isSingleWord('!!')).toBe(false);
  });
});

describe('cambridgeUrl (english monolingual)', () => {
  it('links directly to the entry for a single word', () => {
    expect(cambridgeUrl('Resilient')).toBe(
      'https://dictionary.cambridge.org/us/dictionary/english/resilient',
    );
  });
  it('uses the search endpoint for a phrase', () => {
    expect(cambridgeUrl('break a leg')).toBe(
      'https://dictionary.cambridge.org/us/search/direct/?datasetsearch=english&q=break%20a%20leg',
    );
  });
  it("links a possessive to the headword's entry", () => {
    expect(cambridgeUrl("hull's")).toBe('https://dictionary.cambridge.org/us/dictionary/english/hull');
  });
  it('encodes the query', () => {
    expect(cambridgeUrl("rock 'n' roll")).toContain('q=rock%20');
  });
});

describe('dictionaryHeadword', () => {
  it("strips possessive 's and is/has/will/would/am/are/have contractions", () => {
    expect(dictionaryHeadword("hull's")).toBe('hull');
    expect(dictionaryHeadword("Hull’s,")).toBe('hull');
    expect(dictionaryHeadword("he'll")).toBe('he');
    expect(dictionaryHeadword("they've")).toBe('they');
    expect(dictionaryHeadword("you're")).toBe('you');
    expect(dictionaryHeadword("she'd")).toBe('she');
    expect(dictionaryHeadword("I'm")).toBe('i');
    expect(dictionaryHeadword("O'Neill's")).toBe("o'neill");
  });
  it("drops the apostrophe of a plural possessive", () => {
    expect(dictionaryHeadword("boys'")).toBe('boys');
  });
  it("keeps words whose apostrophe belongs to the entry", () => {
    for (const w of ["don't", "won't", "can't", "ain't", "let's", "o'clock", "ma'am", "y'all", "O'Brien", "rock'n'roll", "well-known"]) {
      expect(dictionaryHeadword(w)).toBe(normalizeWord(w));
    }
  });
  it('leaves phrases and a bare clitic alone', () => {
    expect(dictionaryHeadword("the hull's")).toBe("the hull's");
    expect(dictionaryHeadword("'s")).toBe("'s");
  });
});

describe('extractWordInfo', () => {
  it('prefers US audio and its IPA', () => {
    const json = [
      {
        phonetic: '/həˈloʊ/',
        phonetics: [
          { text: '/həˈləʊ/', audio: 'https://x/hello-uk.mp3' },
          { text: '/həˈloʊ/', audio: 'https://x/hello-us.mp3' },
        ],
      },
    ];
    expect(extractWordInfo(json)).toEqual({
      ipa: '/həˈloʊ/',
      audioUrl: 'https://x/hello-us.mp3',
    });
  });
  it('falls back to UK audio when no US', () => {
    const json = [{ phonetics: [{ text: '/uk/', audio: 'https://x/w-uk.mp3' }] }];
    expect(extractWordInfo(json)).toEqual({ ipa: '/uk/', audioUrl: 'https://x/w-uk.mp3' });
  });
  it('skips empty audio and uses first non-empty', () => {
    const json = [
      { phonetics: [{ text: '/a/', audio: '' }, { text: '/b/', audio: 'https://x/b.mp3' }] },
    ];
    expect(extractWordInfo(json)).toEqual({ ipa: '/b/', audioUrl: 'https://x/b.mp3' });
  });
  it('uses top-level phonetic when chosen audio entry has no text', () => {
    const json = [{ phonetic: '/top/', phonetics: [{ text: '', audio: 'https://x/x-us.mp3' }] }];
    expect(extractWordInfo(json)).toEqual({ ipa: '/top/', audioUrl: 'https://x/x-us.mp3' });
  });
  it('turns protocol-relative audio URLs into https (otherwise rejected by playAudio)', () => {
    const json = [{ phonetics: [{ text: '/w/', audio: '//ssl.gstatic.com/dictionary/static/sounds/w.mp3' }] }];
    expect(extractWordInfo(json).audioUrl).toBe('https://ssl.gstatic.com/dictionary/static/sounds/w.mp3');
  });
  it('returns ipa with null audio when only text exists', () => {
    const json = [{ phonetics: [{ text: '/only/' }] }];
    expect(extractWordInfo(json)).toEqual({ ipa: '/only/', audioUrl: null });
  });
  it('returns nulls for empty / invalid json', () => {
    expect(extractWordInfo([])).toEqual({ ipa: null, audioUrl: null });
    expect(extractWordInfo(null)).toEqual({ ipa: null, audioUrl: null });
    expect(extractWordInfo({})).toEqual({ ipa: null, audioUrl: null });
    expect(extractWordInfo([{ title: 'No Definitions Found' }])).toEqual({
      ipa: null,
      audioUrl: null,
    });
  });
});

describe('extractCambridgeWordInfo', () => {
  it('extracts IPA text and absolutized US mp3 URL from a Cambridge US section', () => {
    const html = `
      <html><body>
        <span class="us dpron-i ">
          <span class="region dreg">us</span>
          <span class="daud">
            <audio>
              <source type="audio/mpeg" src="/media/english/us_pron/r/res/resil/resilient.mp3">
              <source type="audio/ogg" src="/media/english/us_pron_ogg/r/res/resil/resilient.ogg">
            </audio>
          </span>
          <span class="pron dpron">/<span class="ipa dipa lpr-2 lpl-1">rɪˈzɪl.i.ənt</span>/</span>
        </span>
      </body></html>`;
    expect(extractCambridgeWordInfo(html)).toEqual({
      ipa: 'rɪˈzɪl.i.ənt',
      audioUrl: 'https://dictionary.cambridge.org/media/english/us_pron/r/res/resil/resilient.mp3',
    });
  });

  it('returns nulls for empty html', () => {
    expect(extractCambridgeWordInfo('')).toEqual({ ipa: null, audioUrl: null });
  });

  it('returns nulls when there is no US section', () => {
    const html = `
      <html><body>
        <span class="uk dpron-i">
          <span class="ipa dipa">rɪˈzɪl.i.ənt</span>
        </span>
      </body></html>`;
    expect(extractCambridgeWordInfo(html)).toEqual({ ipa: null, audioUrl: null });
  });

  it('returns ipa with null audio when US section has IPA but no mp3 source', () => {
    const html = `
      <html><body>
        <span class="us dpron-i">
          <span class="ipa dipa">rɪˈzɪl.i.ənt</span>
        </span>
      </body></html>`;
    expect(extractCambridgeWordInfo(html)).toEqual({
      ipa: 'rɪˈzɪl.i.ənt',
      audioUrl: null,
    });
  });

  it('keeps intra-day audio without taking the IPA from the Word of the Day', () => {
    const html = `
      <html><body>
        <span class="us dpron-i">
          <span class="region dreg">us</span>
          <span class="daud"><audio>
            <source type="audio/mpeg" src="/media/english/us_pron/u/usb/usbp0/usbp0575.mp3">
          </audio></span>
        </span>
        <div><p>Word of the Day</p><a href="/dictionary/english/spoiler">spoiler</a>
          <span class="ipa dipa">/ˈspɔɪ.lə<span>r</span>/</span>
        </div>
      </body></html>`;
    expect(extractCambridgeWordInfo(html)).toEqual({
      ipa: null,
      audioUrl: 'https://dictionary.cambridge.org/media/english/us_pron/u/usb/usbp0/usbp0575.mp3',
    });
  });

  it('does not take a later audio source when the US span only contains IPA', () => {
    const html = `
      <span class="us dpron-i"><span class="ipa dipa">rʌn</span></span>
      <audio><source type="audio/mpeg" src="/media/english/us_pron/s/spoiler.mp3"></audio>`;
    expect(extractCambridgeWordInfo(html)).toEqual({ ipa: 'rʌn', audioUrl: null });
  });

  it('keeps already-absolute audio URLs as-is', () => {
    const html = `
      <html><body>
        <span class="us dpron-i">
          <source type="audio/mpeg" src="https://cdn.example.com/r.mp3">
          <span class="ipa dipa">rɪˈzɪl.i.ənt</span>
        </span>
      </body></html>`;
    expect(extractCambridgeWordInfo(html)).toEqual({
      ipa: 'rɪˈzɪl.i.ənt',
      audioUrl: 'https://cdn.example.com/r.mp3',
    });
  });

  // 実 HTML 構造の回帰テスト：Cambridge の "interrogation" ページ抜粋。
  // -tion 系では .ipa.dipa の中に <span class="sp dsp">ə</span> が入れ子で挟まり、
  // その直後に "n" が続く。非貪欲な単発正規表現だと最初の </span> で止まり末尾 "n" を
  // 取りこぼす（実機で /ɪnˌter.əˈɡeɪ.ʃə/ になる）回帰。
  it('extracts the full IPA when the dipa span has a nested <span> (e.g. -tion words)', () => {
    const html = `
      <span class="us dpron-i ">
        <span class="region dreg">us</span>
        <span class="daud">
          <audio>
            <source type="audio/mpeg" src="/media/english/us_pron/i/int/inter/interrogation.mp3"/>
          </audio>
        </span>
        <span class="pron dpron">/<span class="ipa dipa lpr-2 lpl-1">ɪnˌter.əˈɡeɪ.ʃ<span class="sp dsp">ə</span>n</span>/</span>
      </span>`;
    expect(extractCambridgeWordInfo(html)).toEqual({
      ipa: 'ɪnˌter.əˈɡeɪ.ʃən',
      audioUrl:
        'https://dictionary.cambridge.org/media/english/us_pron/i/int/inter/interrogation.mp3',
    });
  });

  // 実 HTML 構造の回帰テスト：Cambridge の "around" ページ抜粋。
  // UK ブロックが先に並ぶページでも US が選ばれること、UK の mp3 を誤って拾わないこと、
  // 入れ子の <span class="pron dpron"> 越しに `.ipa.dipa` の中身だけ拾えることを確認する。
  it('extracts the US IPA from a real Cambridge "around"-style slice (UK before US)', () => {
    const html = `
      <span class="uk dpron-i ">
        <span class="region dreg">uk</span>
        <span class="daud">
          <audio>
            <source type="audio/mpeg" src="/media/english/uk_pron/u/uka/ukarm/ukarmho014.mp3"/>
          </audio>
        </span>
        <span class="pron dpron">/<span class="ipa dipa lpr-2 lpl-1">əˈraʊnd</span>/</span>
      </span>
      <span class="us dpron-i ">
        <span class="region dreg">us</span>
        <span class="daud">
          <audio>
            <source type="audio/mpeg" src="/media/english/us_pron/a/aro/aroun/around.mp3"/>
          </audio>
        </span>
        <span class="pron dpron">/<span class="ipa dipa lpr-2 lpl-1">əˈraʊnd</span>/</span>
      </span>
      <div class="lmt--5"></div>`;
    expect(extractCambridgeWordInfo(html)).toEqual({
      ipa: 'əˈraʊnd',
      audioUrl:
        'https://dictionary.cambridge.org/media/english/us_pron/a/aro/aroun/around.mp3',
    });
  });
});

describe('formatIpaForDisplay', () => {
  it('wraps a bare IPA in slashes', () => {
    expect(formatIpaForDisplay('əˈraʊnd')).toBe('/əˈraʊnd/');
  });
  it('keeps the existing wrapping when the IPA already has slashes', () => {
    expect(formatIpaForDisplay('/həˈloʊ/')).toBe('/həˈloʊ/');
  });
  it('trims surrounding whitespace before wrapping', () => {
    expect(formatIpaForDisplay('  əˈraʊnd  ')).toBe('/əˈraʊnd/');
  });
  it('strips multiple leading/trailing slashes and re-wraps once', () => {
    expect(formatIpaForDisplay('//əˈraʊnd//')).toBe('/əˈraʊnd/');
  });
  it('returns empty for empty / slash-only input (caller decides to hide)', () => {
    expect(formatIpaForDisplay('')).toBe('');
    expect(formatIpaForDisplay('   ')).toBe('');
    expect(formatIpaForDisplay('//')).toBe('');
  });
});

// Cambridge 実ページ（incremental）の構造を縮めたもの。見出し語の品詞は hw の後、
// 派生語（incrementally）の品詞は hw の無い pos-header の中にある。
const CAMBRIDGE_INCREMENTAL = `
<div class="pos-header dpos-h"><div class="di-title"><span class="headword hdb tw-bw dhw dpos-h_hw "><span class="hw dhw">incremental</span></span></div><div class="posgram dpos-g hdib lmr-5"><span class="pos dpos" title="A word that describes a noun or pronoun.">adjective</span></div></div>
<div class="pos-header dpos-h"><div class="di-title"><span class="headword hdb tw-bw dhw dpos-h_hw "><span class="hw dhw">incremental</span></span></div><div class="posgram dpos-g hdib lmr-5"><span class="pos dpos" title="A word that describes a noun or pronoun.">adjective</span></div></div>
<span class="runon-head"><span class="w dw">incrementally</span></span><div class="pos-header dpos-h"><span class="pos dpos" title="A word that describes or gives more information about a verb.">adverb</span></div>`;
const CAMBRIDGE_FAST = `
<div class="pos-header dpos-h"><span class="hw dhw">fast</span><div class="posgram"><span class="pos dpos">adjective</span></div></div>
<div class="pos-header dpos-h"><span class="hw dhw">fast</span><div class="posgram"><span class="pos dpos">adverb</span>, <span class="pos dpos">adjective</span></div></div>
<div class="pos-header dpos-h"><span class="hw dhw">fast</span><div class="posgram"><span class="pos dpos">verb</span></div></div>`;

describe('extractCambridgePartsOfSpeech', () => {
  it('見出し語の品詞だけを重複なく返し、派生語（runon）の品詞は含めない', () => {
    expect(extractCambridgePartsOfSpeech(CAMBRIDGE_INCREMENTAL)).toEqual(['adjective']);
  });

  it('複数の品詞を出てきた順に返す（1つの見出しに2つの品詞があっても拾う）', () => {
    expect(extractCambridgePartsOfSpeech(CAMBRIDGE_FAST)).toEqual(['adjective', 'adverb', 'verb']);
  });

  it('品詞が無い・空の HTML では空配列', () => {
    expect(extractCambridgePartsOfSpeech('')).toEqual([]);
    expect(extractCambridgePartsOfSpeech('<html>no entry</html>')).toEqual([]);
  });

  it('extractCambridgeWordInfo は US 発音が無くても品詞を返す', () => {
    expect(extractCambridgeWordInfo(CAMBRIDGE_INCREMENTAL)).toEqual({
      ipa: null,
      audioUrl: null,
      pos: ['adjective'],
    });
  });
});

describe('extractWordInfo の品詞', () => {
  it('dictionaryapi.dev の meanings[].partOfSpeech を重複なく返す', () => {
    const json = [
      { meanings: [{ partOfSpeech: 'adjective' }, { partOfSpeech: 'noun' }] },
      { meanings: [{ partOfSpeech: 'adjective' }] },
    ];
    expect(extractWordInfo(json).pos).toEqual(['adjective', 'noun']);
  });
});

// Cambridge 実ページ（then・run）の構造を縮めたもの。
// 1つ目の見出しは品詞が2つ（adverb, adjective）。2つ目の見出しには成句（then and there）と、
// 末尾に派生語（runon。hw の無い pos-header）がある。
const CAMBRIDGE_DEFS = `
<div class="pr entry-body__el"><div class="pos-header dpos-h"><div class="di-title"><span class="headword hdb tw-bw dhw dpos-h_hw "><span class="hw dhw">then</span></span></div><div class="posgram dpos-g hdib lmr-5"><span class="pos dpos" title="x">adverb</span>, <span class="pos dpos" title="x">adjective</span></div></div>
<div class="pr dsense dsense-noh"><div class="sense-body dsense_b"><div class="def-block ddef_block "><div class="ddef_h"><div class="def ddef_d db">(at) that <a class="query" href="/x">time</a> (in the past or in the future): </div></div></div></div></div></div>
<div class="pr entry-body__el"><div class="pos-header dpos-h"><span class="hw dhw">then</span><span class="pos dpos">adverb</span></div>
<div class="pr dsense "><h3 class="dsense_h"><span class="hw dsense_hw">then</span> <span class="pos dsense_pos">adverb</span></h3><div class="sense-body dsense_b"><div class="def-block ddef_block "><div class="def ddef_d db">next or <a class="query">after</a> that: </div></div>
<div class="pr phrase-block dphrase-block lmb-25"><div class="phrase-head dphrase_h"><span class="phrase-title dphrase-title"><b>then and there</b></span></div><div class="phrase-body dphrase_b"><div class="def-block ddef_block "><div class="def ddef_d db">immediately: </div></div></div></div></div></div>
<div class="pr dsense "><div class="sense-body dsense_b"><div class="def-block ddef_block "><div class="def ddef_d db">in <a>addition</a>: </div></div></div></div>
<span class="runon-head"><span class="w dw">thenly</span></span><div class="pos-header dpos-h"><span class="pos dpos">adverb</span></div><div class="def ddef_d db">a runon definition: </div>
</div>`;

describe('extractCambridgeDefinitions', () => {
  it('見出し語の定義を品詞ごとに取り出し、成句と派生語の定義は除く', () => {
    expect(extractCambridgeDefinitions(CAMBRIDGE_DEFS)).toEqual([
      { pos: 'adverb, adjective', defs: ['(at) that time (in the past or in the future)'] },
      { pos: 'adverb', defs: ['next or after that', 'in addition'] },
    ]);
  });

  it('タグを外し、文字参照を戻し、括弧内の余分な空白と末尾のコロンを取る', () => {
    const html =
      '<div class="pos-header dpos-h"><span class="hw dhw">gauntlet</span><span class="pos dpos">noun</span></div>' +
      '<div class="pr dsense "><div class="def ddef_d db">a long, thick <a>glove</a> ( <a>hand</a> covering), it&#39;s &amp; worn: </div></div>';
    expect(extractCambridgeDefinitions(html)).toEqual([
      { pos: 'noun', defs: ["a long, thick glove (hand covering), it's & worn"] },
    ]);
  });

  it('同じ品詞の重複は省き、1つの品詞につき8個までにする', () => {
    const defs = Array.from({ length: 10 }, (_, i) => `<div class="def ddef_d db">sense ${i}: </div>`).join('');
    const html =
      '<div class="pos-header dpos-h"><span class="hw dhw">run</span><span class="pos dpos">verb</span></div>' +
      `<div class="pr dsense "><div class="def ddef_d db">sense 0: </div>${defs}</div>`;
    const groups = extractCambridgeDefinitions(html);
    expect(groups).toHaveLength(1);
    expect(groups[0].defs).toEqual(['sense 0', 'sense 1', 'sense 2', 'sense 3', 'sense 4', 'sense 5', 'sense 6', 'sense 7']);
  });

  it('前の見出し語の成句で、語義（dsense）に包まれていない後の見出し語の定義を除かない', () => {
    const html =
      '<div class="pos-header dpos-h"><span class="hw dhw">run</span><span class="pos dpos">noun</span></div>' +
      '<div class="pr dsense "><div class="def ddef_d db">an act of running: </div>' +
      '<div class="pr phrase-block dphrase-block"><div class="def ddef_d db">a phrase definition: </div></div></div>' +
      '<div class="pos-header dpos-h"><span class="hw dhw">run</span><span class="pos dpos">verb</span></div>' +
      '<div class="def ddef_d db">to move your legs fast: </div>';
    expect(extractCambridgeDefinitions(html)).toEqual([
      { pos: 'noun', defs: ['an act of running'] },
      { pos: 'verb', defs: ['to move your legs fast'] },
    ]);
  });

  it('定義が無い・空の HTML では空配列', () => {
    expect(extractCambridgeDefinitions('')).toEqual([]);
    expect(extractCambridgeDefinitions('<html>no entry</html>')).toEqual([]);
  });

  it('extractCambridgeWordInfo は定義も返す', () => {
    expect(extractCambridgeWordInfo(CAMBRIDGE_DEFS)).toEqual({
      ipa: null,
      audioUrl: null,
      pos: ['adverb', 'adjective'],
      definitions: [
        { pos: 'adverb, adjective', defs: ['(at) that time (in the past or in the future)'] },
        { pos: 'adverb', defs: ['next or after that', 'in addition'] },
      ],
    });
  });
});

// Cambridge 実ページ（water・run・hair）の文法コードの構造を縮めたもの。
const gram = (inner: string) =>
  `<span class="gram dgram"><a href="/help/codes.html">[ ${inner} ]</a></span>`;
const gc = (c: string) => `<span class="gc dgc">${c}</span>`;
const head = (hw: string, pos: string, extra = '') =>
  `<div class="pos-header dpos-h"><span class="hw dhw">${hw}</span><div class="posgram"><span class="pos dpos">${pos}</span>${extra}</div></div>`;

describe('extractCambridgeGrammar', () => {
  it('語義ごとのコードを品詞ごとにまとめ、両方あれば C/U・I/T にする', () => {
    const html =
      '<div class="pr dictionary" data-id="cald4">' +
      head('run', 'verb') +
      `<div class="pr dsense">${gram(`${gc('I')} or ${gc('T')}`)}<div class="def ddef_d db">x</div></div>` +
      `<div class="pr dsense">${gram(gc('+ to infinitive'))}</div>` +
      `<div class="pr dsense">${gram(`${gc('I')} ${gc('+ adv/prep')}`)}</div>` +
      head('run', 'noun') +
      `<div class="pr dsense">${gram(gc('C'))}</div>` +
      `<div class="pr dsense">${gram(`${gc('C')} usually singular`)}</div>` +
      '</div>';
    expect(extractCambridgeGrammar(html)).toEqual({ verb: 'I/T', noun: 'C' });
  });

  it('見出しのコード（noun [ C or U ]）も拾う', () => {
    const html = head('hair', 'noun', gram(`${gc('C')} or ${gc('U')}`));
    expect(extractCambridgeGrammar(html)).toEqual({ noun: 'C/U' });
  });

  it('最初の辞書にコードがある品詞は、後ろの辞書のコードを混ぜない', () => {
    const html =
      '<div class="pr dictionary" data-id="cald4">' + head('information', 'noun') +
      `<div class="pr dsense">${gram(gc('U'))}</div></div>` +
      '<div class="pr dictionary" data-id="cbed">' + head('information', 'noun') +
      `<div class="pr dsense">${gram(gc('C'))}</div></div>`;
    expect(extractCambridgeGrammar(html)).toEqual({ noun: 'U' });
  });

  it('最初の辞書にコードが無い品詞だけ、後ろの辞書のコードで補う（side の動詞は American Dictionary にだけある）', () => {
    const html =
      '<div class="pr dictionary" data-id="cald4">' + head('side', 'noun') +
      `<div class="pr dsense">${gram(gc('C'))}</div></div>` +
      '<div class="pr dictionary" data-id="cacd">' + head('side', 'noun') +
      `<div class="pr dsense">${gram(gc('U'))}</div>` +
      head('side', 'verb', gram(`${gc('I')} always ${gc('+ adv/prep')}`)) + '</div>' +
      '<div class="pr dictionary" data-id="cbed">' + head('side', 'verb') +
      `<div class="pr dsense">${gram(gc('T'))}</div></div>`;
    expect(extractCambridgeGrammar(html)).toEqual({ noun: 'C', verb: 'I' });
  });

  it('成句・派生語・名詞/動詞以外のコードは除く', () => {
    const html =
      head('water', 'noun') +
      `<div class="pr dsense">${gram(gc('U'))}` +
      `<div class="pr phrase-block dphrase-block">${gram(gc('C'))}</div></div>` +
      '<span class="runon-head"><span class="w dw">watery</span></span><div class="pos-header dpos-h"><span class="pos dpos">verb</span></div>' +
      gram(gc('T')) +
      head('fast', 'adjective') + gram(gc('before noun'));
    expect(extractCambridgeGrammar(html)).toEqual({ noun: 'U' });
  });

  it('コードが無い・空の HTML では空', () => {
    expect(extractCambridgeGrammar('')).toEqual({});
    expect(extractCambridgeGrammar(head('then', 'adverb'))).toEqual({});
  });

  it('extractCambridgeWordInfo はコードがあれば grammar を返す', () => {
    expect(extractCambridgeWordInfo(head('hair', 'noun', gram(`${gc('C')} or ${gc('U')}`))).grammar).toEqual({ noun: 'C/U' });
    expect(extractCambridgeWordInfo(head('then', 'adverb'))).not.toHaveProperty('grammar');
  });
});

describe('cambridgeRedirectTarget', () => {
  it('転送後の URL から見出し語を取り出す', () => {
    expect(cambridgeRedirectTarget('https://dictionary.cambridge.org/dictionary/english/median?q=strips')).toBe('median');
    expect(cambridgeRedirectTarget('https://dictionary.cambridge.org/us/dictionary/english/median-strip')).toBe('median-strip');
  });
  it('URL が無い・辞書ページでなければ null', () => {
    expect(cambridgeRedirectTarget('')).toBeNull();
    expect(cambridgeRedirectTarget(undefined)).toBeNull();
    expect(cambridgeRedirectTarget('https://dictionary.cambridge.org/us/search/')).toBeNull();
  });
});

describe('isRelatedHeadword', () => {
  it.each([
    ['strip', 'strip'],
    ['cats', 'cat'],
    ['boxes', 'box'],
    ['tries', 'try'],
    ['happier', 'happy'],
    ['makes', 'make'],
    ['hopes', 'hope'],
    ['stopping', 'stop'],
    ['making', 'make'],
    ['colours', 'colour'],
    ['realise', 'realize'],
  ])('%s → %s は同じ語として扱う', (word, target) => {
    expect(isRelatedHeadword(word, target)).toBe(true);
  });
  it.each([
    ['strips', 'median'],
    ['strips', 'medium'],
    ['cat', 'dog'],
  ])('%s → %s は別の語', (word, target) => {
    expect(isRelatedHeadword(word, target)).toBe(false);
  });
});

describe('inflectionBaseCandidates', () => {
  it('規則変化の語尾を外した原形の候補を返す', () => {
    expect(inflectionBaseCandidates('strips')).toContain('strip');
    expect(inflectionBaseCandidates('boxes')).toContain('box');
    expect(inflectionBaseCandidates('tries')).toContain('try');
    expect(inflectionBaseCandidates('stopped')).toContain('stop');
    expect(inflectionBaseCandidates('making')).toContain('make');
  });
  it('候補に元の語は含めず、変化形でなければ空', () => {
    expect(inflectionBaseCandidates('strips')).not.toContain('strips');
    expect(inflectionBaseCandidates('median')).toEqual([]);
  });
});


describe('isInflectionBase', () => {
  it('規則変化の原形だけを原形とみなし、綴り違いは含めない', () => {
    for (const [w, b] of [['cats', 'cat'], ['stopped', 'stop'], ['colours', 'color']]) expect(isInflectionBase(w, b)).toBe(true);
    for (const [w, b] of [['realise', 'realize'], ['traveller', 'traveler'], ['news', 'news'], ['strips', 'median']]) {
      expect(isInflectionBase(w, b)).toBe(false);
    }
  });
});

describe('verbBaseCandidates', () => {
  it('動詞の活用形に見える語だけ原形の候補を返す', () => {
    expect(verbBaseCandidates('soiled')[0]).toBe('soil');
    expect(verbBaseCandidates('running')).toContain('run');
    expect(verbBaseCandidates('soils')).toEqual(['soil']);
    expect(verbBaseCandidates('boxer')).toEqual([]);
    expect(verbBaseCandidates('dirty')).toEqual([]);
  });
});

describe('アクセント付きの語', () => {
  it('末尾・先頭のアクセント付きの文字を落とさない', () => {
    expect(normalizeWord('voilà!')).toBe('voilà');
    expect(normalizeWord('"Éclair"')).toBe('éclair');
    expect(normalizeWord('VOILÀ'.normalize('NFD'))).toBe('voilà');
    expect(cambridgeUrl('voilà')).toBe('https://dictionary.cambridge.org/us/dictionary/english/voil%C3%A0');
  });

  it("アクセント付きの文字の後の 's も外す", () => {
    expect(dictionaryHeadword("fiancée's")).toBe('fiancée');
    expect(dictionaryHeadword("fiancé'")).toBe('fiancé');
  });

  it.each([['voilà', 'voila'], ['naïve', 'naive'], ['résumé', 'resume'], ['cafés', 'cafe']])(
    '%s から %s への転送は同じ語とみなす', (word, target) => {
      expect(isRelatedHeadword(word, target)).toBe(true);
    },
  );

  it('déjà から deja-vu への転送は別の語とみなす', () => {
    expect(isRelatedHeadword('déjà', 'deja-vu')).toBe(false);
  });
});

describe('extractCambridgeWordInfo の変化形', () => {
  it('見出しの横の変化形を重複なしで返し、無ければ省く', () => {
    const inf = (w: string) => `<span class="inf-group dinfg "><b class="inf dinf">${w}</b></span>`;
    expect(extractCambridgeWordInfo(inf('going') + inf('went') + inf('Went')).inflections).toEqual(['going', 'went']);
    expect(extractCambridgeWordInfo('<p>x</p>').inflections).toBeUndefined();
  });
});

describe('子音を重ねる語の見分け', () => {
  it('重ねる語なのに重ねていない形は、別の語の変化形とみなす', () => {
    expect(breaksDoubling('scared', 'scar', ['-rr-'])).toBe(true);
    expect(breaksDoubling('scarred', 'scar', ['-rr-'])).toBe(false);
    expect(breaksDoubling('traveled', 'travel', ['-ll-', '-l-'])).toBe(false);
    expect(breaksDoubling('focused', 'focus', ['-s- or -ss-'])).toBe(false);
    expect(breaksDoubling('visited', 'visit', undefined)).toBe(false);
  });

  it('e の脱落や重ねがありうる形だけを、綴りでは決めきれないとする', () => {
    for (const [w, b] of [['hazing', 'haz'], ['scared', 'scar'], ['raging', 'rag']]) expect(isAmbiguousStem(w, b)).toBe(true);
    for (const [w, b] of [['soiled', 'soil'], ['hazing', 'haze'], ['cats', 'cat']]) expect(isAmbiguousStem(w, b)).toBe(false);
  });
});
