import { describe, it, expect, vi } from 'vitest';
import { createWordInfoFetcher } from '../src/background/wordInfo';

const CAMBRIDGE_US_AUDIO = '<span class="daud"><audio><source type="audio/mpeg" src="/media/english/us_pron/r/run.mp3"/></audio></span>';
const INTRADAY_AUDIO_PATH = '/media/english/us_pron/u/usb/usbp0/usbp0575.mp3';
const INTRADAY_CAMBRIDGE = `<span class="us dpron-i"><audio><source type="audio/mpeg" src="${INTRADAY_AUDIO_PATH}"></audio></span>`;
const CAMBRIDGE_WITH_AUDIO = `
<span class="us dpron-i "><span class="region dreg">us</span>
${CAMBRIDGE_US_AUDIO}
<span class="pron dpron">/<span class="ipa dipa lpr-2 lpl-1">rʌn</span>/</span></span>`;
const CAMBRIDGE_IPA_ONLY = `
<span class="us dpron-i "><span class="region dreg">us</span>
<span class="pron dpron">/<span class="ipa dipa lpr-2 lpl-1">rʌn</span>/</span></span>`;
const DICT_API_JSON = [{ phonetics: [{ text: '/rʌn/', audio: 'https://api.dictionaryapi.dev/media/pronunciations/en/run-us.mp3' }] }];

function response(body: string | unknown, ok = true): Response {
  return {
    ok,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
  } as Response;
}

function fetcher(cambridge: Response, dictApi: Response) {
  return vi.fn(async (url: string | URL | Request) =>
    String(url).startsWith('https://dictionary.cambridge.org') ? cambridge : dictApi,
  );
}

describe('createWordInfoFetcher', () => {
  it('Cambridge に IPA と音源があればそれを使い、予備APIは呼ばない', async () => {
    const f = fetcher(response(CAMBRIDGE_WITH_AUDIO), response(DICT_API_JSON));
    const info = await createWordInfoFetcher(f)('run');
    expect(info).toEqual({ ipa: 'rʌn', audioUrl: 'https://dictionary.cambridge.org/media/english/us_pron/r/run.mp3' });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('Cambridge が IPA だけのときは、予備APIの音源で補う', async () => {
    const f = fetcher(response(CAMBRIDGE_IPA_ONLY), response(DICT_API_JSON));
    const info = await createWordInfoFetcher(f)('run');
    expect(info).toEqual({ ipa: 'rʌn', audioUrl: 'https://api.dictionaryapi.dev/media/pronunciations/en/run-us.mp3' });
  });

  it('Cambridge 未収録なら予備APIの結果を使う', async () => {
    const f = fetcher(response('', false), response(DICT_API_JSON));
    const info = await createWordInfoFetcher(f)('run');
    expect(info).toMatchObject({ ipa: '/rʌn/', audioUrl: 'https://api.dictionaryapi.dev/media/pronunciations/en/run-us.mp3' });
  });

  it('Cambridge に音源だけあれば、予備APIに発音記号がなくても音源を使う', async () => {
    const audioOnly = `<span class="us dpron-i">${CAMBRIDGE_US_AUDIO}</span>`;
    const f = fetcher(response(audioOnly), response([{ word: 'run', phonetics: [] }]));
    expect(await createWordInfoFetcher(f)('run')).toEqual({
      ipa: null,
      audioUrl: 'https://dictionary.cambridge.org/media/english/us_pron/r/run.mp3',
    });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it.each(['intraday', 'intra-day'])('%s の発音記号を補い、Cambridge の音源を使う', async (word) => {
    const f = fetcher(response(INTRADAY_CAMBRIDGE), response([{ word, phonetics: [] }]));
    expect(await createWordInfoFetcher(f)(word)).toEqual({
      ipa: 'ˈɪntrəˌdeɪ',
      audioUrl: `https://dictionary.cambridge.org${INTRADAY_AUDIO_PATH}`,
    });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('通信失敗時も intraday の発音記号を補い、次の検索で音源を再取得する', async () => {
    const f = fetcher(response(INTRADAY_CAMBRIDGE), response([{ word: 'intraday', phonetics: [] }]))
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'));
    const get = createWordInfoFetcher(f);
    expect(await get('intraday')).toEqual({ ipa: 'ˈɪntrəˌdeɪ', audioUrl: null, cambridgeFailed: true });
    expect((await get('intraday')).audioUrl).toBe(`https://dictionary.cambridge.org${INTRADAY_AUDIO_PATH}`);
  });

  it('取得できた結果は覚えておき、同じ単語で再取得しない', async () => {
    const f = fetcher(response(CAMBRIDGE_WITH_AUDIO), response(DICT_API_JSON));
    const get = createWordInfoFetcher(f);
    await get('run');
    await get('run');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('何も取れなかった結果は覚えない（一時的な失敗で以後ずっと音源なしにしない）', async () => {
    const f = vi.fn(async () => { throw new Error('offline'); });
    const get = createWordInfoFetcher(f);
    expect(await get('run')).toEqual({ ipa: null, audioUrl: null, cambridgeFailed: true });
    await get('run');
    expect(f.mock.calls.length).toBeGreaterThan(2);
  });

  it('Cambridge の見出し語の品詞を返す', async () => {
    const html = `<div class="pos-header dpos-h"><span class="hw dhw">run</span><span class="pos dpos">verb</span></div>${CAMBRIDGE_WITH_AUDIO}`;
    const f = fetcher(response(html), response(DICT_API_JSON));
    expect((await createWordInfoFetcher(f)('run')).pos).toEqual(['verb']);
  });

  it('Cambridge に品詞が無ければ予備APIの品詞を使う', async () => {
    const f = fetcher(response('', false), response([{ ...DICT_API_JSON[0], meanings: [{ partOfSpeech: 'verb' }] }]));
    expect((await createWordInfoFetcher(f)('run')).pos).toEqual(['verb']);
  });

  it('品詞だけ取れた結果も覚えておく', async () => {
    const html = '<div class="pos-header dpos-h"><span class="hw dhw">run</span><span class="pos dpos">verb</span></div>';
    const f = fetcher(response(html), response([]));
    const get = createWordInfoFetcher(f);
    await get('run');
    const calls = f.mock.calls.length;
    expect((await get('run')).pos).toEqual(['verb']);
    expect(f).toHaveBeenCalledTimes(calls);
  });

  it('同じ単語の同時取得は1回の通信にまとめる（発音と解説が同時に辞書を引く）', async () => {
    const f = fetcher(response(CAMBRIDGE_WITH_AUDIO), response(DICT_API_JSON));
    const get = createWordInfoFetcher(f);
    const [a, b] = await Promise.all([get('run'), get('run')]);
    expect(a).toEqual(b);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('Cambridge の見出し語の定義を返す（予備APIで補うときも残す）', async () => {
    const html =
      '<div class="pos-header dpos-h"><span class="hw dhw">run</span><span class="pos dpos">verb</span></div>' +
      `<div class="pr dsense "><div class="def ddef_d db">to move fast: </div></div>${CAMBRIDGE_IPA_ONLY}`;
    const f = fetcher(response(html), response(DICT_API_JSON));
    const info = await createWordInfoFetcher(f)('run');
    expect(info.definitions).toEqual([{ pos: 'verb', defs: ['to move fast'] }]);
    expect(info.audioUrl).toBe('https://api.dictionaryapi.dev/media/pronunciations/en/run-us.mp3');
  });

  it('Cambridge の文法コード（C/U・I/T）を返す（予備APIで補うときも残す）', async () => {
    const html =
      '<div class="pos-header dpos-h"><span class="hw dhw">run</span><span class="pos dpos">verb</span></div>' +
      '<div class="pr dsense "><span class="gram dgram"><a>[ <span class="gc dgc">I</span> or <span class="gc dgc">T</span> ]</a></span></div>' +
      CAMBRIDGE_IPA_ONLY;
    const f = fetcher(response(html), response(DICT_API_JSON));
    expect((await createWordInfoFetcher(f)('run')).grammar).toEqual({ verb: 'I/T' });
  });

  it('品詞と定義が取れた結果は覚えておく', async () => {
    const html =
      '<div class="pos-header dpos-h"><span class="hw dhw">run</span><span class="pos dpos">verb</span></div>' +
      '<div class="pr dsense "><div class="def ddef_d db">to move fast: </div></div>';
    const f = fetcher(response(html), response([]));
    const get = createWordInfoFetcher(f);
    await get('run');
    const calls = f.mock.calls.length;
    expect((await get('run')).definitions).toEqual([{ pos: 'verb', defs: ['to move fast'] }]);
    expect(f).toHaveBeenCalledTimes(calls);
  });

  describe('Cambridge が別の語のページへ転送したとき', () => {
    const page = (word: string, ipa: string) =>
      `<div class="pos-header dpos-h"><span class="hw dhw">${word}</span><span class="pos dpos">noun</span></div>` +
      `<span class="us dpron-i"><audio><source type="audio/mpeg" src="/media/english/us_pron/${word}.mp3"/></audio>` +
      `<span class="pron dpron">/<span class="ipa dipa">${ipa}</span>/</span></span>`;
    // 転送後の URL を持つ応答（fetch は転送を自動でたどり、Response.url が転送先になる）。
    const redirected = (body: string, url: string): Response => ({ ...response(body), url }) as Response;
    const CAM = 'https://dictionary.cambridge.org/dictionary/english/';

    it('strips → median のような無関係な転送は使わず、原形 strip のページを引き直す', async () => {
      const f = vi.fn(async (url: string) => {
        if (url === `${CAM}strips`) return redirected(page('median', 'ˈmiː.di.ən'), `${CAM}median?q=strips`);
        if (url === `${CAM}strip`) return redirected(page('strip', 'strɪp'), `${CAM}strip`);
        return response('', false);
      });
      const info = await createWordInfoFetcher(f)('strips');
      expect(info).toMatchObject({
        ipa: null,
        audioUrl: null,
        base: { word: 'strip', ipa: 'strɪp', audioUrl: 'https://dictionary.cambridge.org/media/english/us_pron/strip.mp3' },
      });
      expect(info.headword).toBe('strip');
    });

    it('原形も見つからなければ転送先の情報は使わず、予備APIに任せる', async () => {
      const f = vi.fn(async (url: string) => {
        if (url.startsWith(CAM)) return redirected(page('median', 'ˈmiː.di.ən'), `${CAM}median?q=strips`);
        return response(DICT_API_JSON);
      });
      const info = await createWordInfoFetcher(f)('strips');
      expect(info.audioUrl).toBe('https://api.dictionaryapi.dev/media/pronunciations/en/run-us.mp3');
      expect(info.headword).toBeUndefined();
    });

    it('cats → cat では原形の発音を分けて返し、変化形の発音は予備APIから取る', async () => {
      const f = vi.fn(async (url: string) =>
        url.includes('dictionaryapi')
          ? response([{ phonetics: [{ text: '/kæts/', audio: 'https://example.com/cats-us.mp3' }] }])
          : redirected(page('cat', 'kæt'), `${CAM}cat?q=cats`),
      );
      const info = await createWordInfoFetcher(f)('cats');
      expect(info).toMatchObject({ ipa: '/kæts/', audioUrl: 'https://example.com/cats-us.mp3', headword: 'cat' });
      expect(info.base).toMatchObject({ word: 'cat', ipa: 'kæt' });
    });

    it('予備APIの返事が来なくても、原形の発音は待たせすぎずに返す', async () => {
      vi.useFakeTimers();
      try {
        const f = vi.fn((url: string) =>
          url.includes('dictionaryapi')
            ? new Promise<Response>(() => {})
            : Promise.resolve(redirected(page('cat', 'kæt'), `${CAM}cat?q=cats`)),
        );
        const got = createWordInfoFetcher(f)('cats');
        await vi.advanceTimersByTimeAsync(2000);
        expect(await got).toMatchObject({ ipa: null, base: { word: 'cat' } });
      } finally {
        vi.useRealTimers();
      }
    });

    it('walked のページで取れる音声が walk のものなら、walk を原形として分ける', async () => {
      const html = '<span class="hw dhw">walked</span>' + page('walk', 'wɑːk').replace(/^/, '<span class="hw dhw">walk</span>');
      const f = vi.fn(async (url: string) => (url.includes('dictionaryapi') ? response([]) : response(html)));
      const info = await createWordInfoFetcher(f)('walked');
      expect(info).toMatchObject({ ipa: null, base: { word: 'walk', ipa: 'wɑːk' } });
    });
  });

  describe('引いた語のページが成句のページだったとき（転送なし）', () => {
    const CAM = 'https://dictionary.cambridge.org/dictionary/english/';
    const DICT = '<div class="pr dictionary" data-id="x">';
    const phrase = (title: string) =>
      `<div class="idiom-block"><div class="di-title"><h2 class="headword tw-bw dhw dpos-h_hw "><b>${title}</b></h2></div>` +
      '<span class="di-info"><span class="pos dpos" title="">phrase</span></span></div>';
    const entry = (word: string, pos: string, ipa: string) =>
      `<div class="pos-header dpos-h"><span class="hw dhw">${word}</span><span class="pos dpos">${pos}</span></div>` +
      `<span class="us dpron-i"><audio><source type="audio/mpeg" src="/media/english/us_pron/${word}.mp3"/></audio>` +
      `<span class="pron dpron">/<span class="ipa dipa">${ipa}</span>/</span></span>`;
    // 原形のページには、成句が phrase-title として載っている。
    const inner = (title: string) =>
      `<div class="phrase-head"><span class="phrase-title dphrase-title">${title}</span></div>`;
    const site = (pages: Record<string, string>, api: unknown = []) =>
      vi.fn(async (url: string) => {
        if (!url.startsWith(CAM)) return response(api);
        const html = pages[url.slice(CAM.length)];
        return html === undefined ? response('', false) : ({ ...response(html), url } as Response);
      });

    it('stacks → 「the stacks」のページは使わず、原形 stack の品詞と見出し語を返す', async () => {
      const f = site({ stacks: DICT + phrase('the stacks'), stack: DICT + entry('stack', 'noun', 'stæk') + inner('the stacks') });
      const info = await createWordInfoFetcher(f)('stacks');
      expect(info.headword).toBe('stack');
      expect(info.pos).toEqual(['noun']);
    });

    it('見出しの中にタグがあっても見分け（someone\'s looks）、発音は原形でなく引いた語のものを使う', async () => {
      const f = site(
        { looks: DICT + phrase('<span class="obj dobj">someone\'s</span> looks'), look: DICT + entry('look', 'verb', 'lʊk') + inner('<span class="obj dobj">someone\'s</span> looks') },
        [{ phonetics: [{ text: '/lʊks/', audio: 'https://example.com/looks-us.mp3' }] }],
      );
      const info = await createWordInfoFetcher(f)('looks');
      expect(info).toMatchObject({ headword: 'look', ipa: '/lʊks/', audioUrl: 'https://example.com/looks-us.mp3' });
    });

    it('後ろの辞書にだけ単語の見出しがあっても、先頭が別の成句なら原形を使う（brains → the brains）', async () => {
      const f = site({
        brains: DICT + phrase('the brains') + DICT + entry('brains', 'noun', 'breɪnz'),
        brain: DICT + entry('brain', 'noun', 'breɪn') + inner('the brains'),
      });
      const info = await createWordInfoFetcher(f)('brains');
      expect(info).toMatchObject({ headword: 'brain', ipa: 'breɪnz' });
    });

    it('単語の見出しがどこにも無ければ、成句の題が同じ語でも原形を使う（words）', async () => {
      const f = site({ words: DICT + phrase('words'), word: DICT + entry('word', 'noun', 'wɝːd') + inner('words') });
      expect((await createWordInfoFetcher(f)('words')).headword).toBe('word');
    });

    it('綴りが近いだけの別の語（ropes → 略語の ROP）は飛ばし、成句が載っている原形 rope を使う', async () => {
      const f = site({
        ropes: DICT + phrase('the ropes'),
        rop: DICT + entry('ROP', 'adjective', 'x'),
        rope: DICT + entry('rope', 'noun', 'roʊp') + inner('the ropes'),
      });
      expect((await createWordInfoFetcher(f)('ropes')).headword).toBe('rope');
    });

    it.each([
      ['goods', DICT + phrase('goods') + DICT + entry('goods', 'plural noun', 'ɡʊdz')],
      ['times', DICT + phrase('the times') + entry('times', 'preposition', 'taɪmz')],
      ['news', DICT + entry('news', 'noun', 'nuːz') + phrase('the news')],
    ])('単語そのもののページ（%s）は引き直さない', async (word, html) => {
      const f = site({ [word]: html });
      expect((await createWordInfoFetcher(f)(word)).headword).toBeUndefined();
      expect(f).toHaveBeenCalledTimes(1);
    });

    it('原形のページが無ければ、引いた語のページのままにする', async () => {
      const f = site({ stacks: DICT + phrase('the stacks') });
      expect((await createWordInfoFetcher(f)('stacks')).headword).toBeUndefined();
    });
  });
});

describe('Cambridge を読めないとき', () => {
  const RUN_AUDIO = 'https://dictionary.cambridge.org/media/english/us_pron/r/run.mp3';
  const refused = (status: number, headers: Record<string, string> = {}): Response =>
    new Response('Just a moment...', { status, headers });

  it('1回だけ取り直し、読めれば Cambridge の音源を使って失敗を記録しない', async () => {
    const onCambridgeFailure = vi.fn();
    const f = fetcher(response(CAMBRIDGE_WITH_AUDIO), response(DICT_API_JSON)).mockResolvedValueOnce(refused(503));
    const info = await createWordInfoFetcher(f, { onCambridgeFailure, retryDelayMs: 0 })('run');
    expect(info.audioUrl).toBe(RUN_AUDIO);
    expect(f).toHaveBeenCalledTimes(2);
    expect(onCambridgeFailure).not.toHaveBeenCalled();
  });

  it('予備で代用した結果は覚えず、次に読めたら Cambridge に戻る。理由も伝える', async () => {
    const onCambridgeFailure = vi.fn();
    const blocked = refused(403, { 'cf-mitigated': 'challenge' });
    const f = fetcher(response(CAMBRIDGE_WITH_AUDIO), response(DICT_API_JSON))
      .mockResolvedValueOnce(blocked).mockResolvedValueOnce(blocked);
    const get = createWordInfoFetcher(f, { onCambridgeFailure, retryDelayMs: 0 });
    expect((await get('run')).ipa).toBe('/rʌn/');
    expect(onCambridgeFailure).toHaveBeenCalledExactlyOnceWith('HTTP 403（自動アクセスの確認: challenge）');
    expect((await get('run')).audioUrl).toBe(RUN_AUDIO);
  });

  it.each([[404, 0], [429, 1]])('HTTP %i は取り直さない', async (status, failures) => {
    const onCambridgeFailure = vi.fn();
    const f = fetcher(refused(status), response(DICT_API_JSON));
    await createWordInfoFetcher(f, { onCambridgeFailure, retryDelayMs: 0 })('run');
    expect(f).toHaveBeenCalledTimes(2); // Cambridge 1回＋予備1回
    expect(onCambridgeFailure).toHaveBeenCalledTimes(failures);
  });
});
