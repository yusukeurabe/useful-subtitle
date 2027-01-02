import { describe, it, expect, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../src/background/handler';
import { AiError, callAnthropic, type AnthropicParams } from '../src/background/aiClient';
import { DEFAULT_SETTINGS as INITIAL_SETTINGS } from '../src/shared/settings';
import type { WordInfo } from '../src/shared/dictionary';

/** 送信に同意済みの設定（同意前の動きは別に確かめる）。 */
const DEFAULT_SETTINGS = { ...INITIAL_SETTINGS, dataConsent: true };

function deps(overrides: Partial<HandlerDeps> = {}): HandlerDeps {
  return {
    getSettings: async () => ({ ...DEFAULT_SETTINGS, apiKey: 'sk-ant' }),
    getCached: async () => undefined,
    setCached: async () => {},
    callAi: async () => 'AI_RESULT',
    callSubscription: async () => 'NATIVE',
    getWordInfo: async () => ({ ipa: null, audioUrl: null }),
    playOffscreenAudio: async () => {},
    loginSubscription: async () => {},
    ...overrides,
  };
}

describe('handleRequest', () => {
  it('returns NO_API_KEY when the key is empty', async () => {
    const res = await handleRequest(
      { type: 'translateLine', text: 'Hello' },
      deps({ getSettings: async () => DEFAULT_SETTINGS }),
    );
    expect(res).toEqual({ ok: false, code: 'NO_API_KEY', error: expect.any(String) });
  });

  it('translates on a cache miss and stores the result', async () => {
    let stored: [string, string] | null = null;
    const res = await handleRequest(
      { type: 'translateLine', text: 'Hello' },
      deps({
        setCached: async (k: string, v: string) => {
          stored = [k, v];
        },
      }),
    );
    expect(res).toEqual({ ok: true, text: 'AI_RESULT' });
    expect(stored![1]).toBe('AI_RESULT');
  });

  it('does not cache a refusal returned by the Messages API', async () => {
    const setCached = vi.fn(async () => {});
    const fakeFetch = async () => new Response(JSON.stringify({
      stop_reason: 'refusal',
      content: [{ type: 'text', text: 'I cannot answer this request.' }],
    }), { status: 200 });
    const res = await handleRequest(
      { type: 'translateLine', text: 'Hello' },
      deps({ callAi: (params) => callAnthropic(params, fakeFetch as typeof fetch), setCached }),
    );
    expect(res).toEqual({ ok: false, code: 'UNKNOWN', error: expect.stringContaining('拒否') });
    expect(setCached).not.toHaveBeenCalled();
  });

  it('returns the cached value without calling the AI', async () => {
    let aiCalled = false;
    const res = await handleRequest(
      { type: 'translateLine', text: 'Hello' },
      deps({
        getCached: async () => 'CACHED',
        callAi: async () => {
          aiCalled = true;
          return 'AI_RESULT';
        },
      }),
    );
    expect(res).toEqual({ ok: true, text: 'CACHED' });
    expect(aiCalled).toBe(false);
  });

  it('maps an AiError to an error response with its code', async () => {
    const res = await handleRequest(
      { type: 'explainSelection', selection: 'x', context: 'y' },
      deps({
        callAi: async () => {
          throw new AiError('RATE_LIMIT', 'too many');
        },
      }),
    );
    expect(res).toEqual({ ok: false, code: 'RATE_LIMIT', error: 'too many' });
  });

  it('passes the selected phrase to the AI for explainSelection', async () => {
    let received: AnthropicParams | null = null;
    await handleRequest(
      { type: 'explainSelection', selection: 'break a leg', context: 'break a leg!' },
      deps({
        callAi: async (p: AnthropicParams) => {
          received = p;
          return 'ok';
        },
      }),
    );
    expect(received!.user).toContain('break a leg');
  });

  it('前後の字幕を解説プロンプトに渡す（explainSelection / explainSentence）', async () => {
    const users: string[] = [];
    const d = deps({
      callAi: async (p: AnthropicParams) => {
        users.push(p.user);
        return '説明: ok';
      },
    });
    await handleRequest({ type: 'explainSelection', selection: 'take', context: "I'm gonna take", after: ['a rain check.'] }, d);
    await handleRequest({ type: 'explainSentence', text: "I'm gonna take", before: ['So?'] }, d);
    expect(users[0]).toContain('次の字幕: "a rain check."');
    expect(users[1]).toContain('前の字幕: "So?"');
  });

  it('1単語の解説では辞書の品詞を引いてプロンプトに渡す', async () => {
    let system = '';
    const looked: string[] = [];
    await handleRequest(
      { type: 'explainSelection', selection: 'Incremental.', context: '$30 trillion a year incremental.' },
      deps({
        getWordInfo: async (w: string) => {
          looked.push(w);
          return { ipa: null, audioUrl: null, pos: ['adjective'] };
        },
        callAi: async (p: AnthropicParams) => {
          system = p.system;
          return 'ok';
        },
      }),
    );
    expect(looked).toEqual(['incremental']);
    expect(system).toContain('辞書に載っている品詞: adjective');
  });

  it('soiled のように活用形が形容詞の見出し語なら、原形の動詞 soil の辞書も渡し、原形の行を残す', async () => {
    let system = '';
    const looked: string[] = [];
    const res = await handleRequest(
      { type: 'explainSelection', selection: 'soiled', context: 'The baby soiled his diaper.' },
      deps({
        getWordInfo: async (w: string) => {
          looked.push(w);
          if (w === 'soiled') {
            return { ipa: null, audioUrl: null, pos: ['adjective'], definitions: [{ pos: 'adjective', defs: ['dirty'] }] };
          }
          if (w === 'soil') {
            return {
              ipa: null,
              audioUrl: null,
              pos: ['noun', 'verb'],
              definitions: [
                { pos: 'noun', defs: ['the material on the surface of the ground'] },
                { pos: 'verb', defs: ['to make something dirty'] },
              ],
              grammar: { noun: 'C/U', verb: 'T' },
            };
          }
          return { ipa: null, audioUrl: null };
        },
        callAi: async (p: AnthropicParams) => {
          system = p.system;
          return '原形: soil\nV[I/T]: 汚す | [2]\n説明: soil の過去形。';
        },
      }),
    );
    expect(looked).toContain('soil');
    expect(system).toContain('動詞 "soil" の活用形');
    expect(system).toContain('[2] (verb (soil)) to make something dirty');
    expect(system).not.toContain('the material on the surface of the ground');
    expect(res).toEqual({ ok: true, text: '原形: soil\nV[T]: 汚す | to make something dirty\n説明: soil の過去形。' });
  });

  it('形容詞として書かれた応答や、渡していない原形の行は残さない', async () => {
    const getWordInfo = async (w: string) =>
      w === 'soil'
        ? { ipa: null, audioUrl: null, pos: ['verb'], definitions: [{ pos: 'verb', defs: ['to make something dirty'] }] }
        : { ipa: null, audioUrl: null, pos: ['adjective'] };
    const res = await handleRequest(
      { type: 'explainSelection', selection: 'soiled', context: 'soiled clothes' },
      deps({ getWordInfo, callAi: async () => '原形: dirt\nAdj.: 汚れた\n説明: 形容詞。' }),
    );
    expect(res).toEqual({ ok: true, text: 'Adj.: 汚れた\n説明: 形容詞。' });
  });

  describe('AI が書いた原形の行', () => {
    const pages: Record<string, Partial<WordInfo>> = {
      go: { definitions: [{ pos: 'verb', defs: ['to travel'] }], inflections: ['going', 'went', 'gone'] },
      child: { definitions: [{ pos: 'noun', defs: ['a young person'] }], inflections: ['children'] },
      body: { definitions: [{ pos: 'noun', defs: ['the physical structure'] }] },
      bodega: { definitions: [{ pos: 'noun', defs: ['a small shop'] }] },
      hazing: { pos: ['noun'], definitions: [{ pos: 'noun', defs: ['the activity of playing tricks'] }] },
      haz: { pos: ['verb'] },
      haze: { pos: ['noun', 'verb'], definitions: [{ pos: 'verb', defs: ['to play tricks on someone'] }] },
      scared: { pos: ['adjective'] },
      scar: { pos: ['verb'], definitions: [{ pos: 'verb', defs: ['to leave a mark'] }], inflections: ['-rr-'] },
      scare: { pos: ['verb'], definitions: [{ pos: 'verb', defs: ['to frighten'] }] },
      caring: { pos: ['adjective'] },
      car: { pos: ['noun'], definitions: [{ pos: 'noun', defs: ['a road vehicle'] }] },
      care: { pos: ['verb'], definitions: [{ pos: 'verb', defs: ['to think something is important'] }] },
      take: { cambridgeFailed: true },
      bodegas: { pos: ['noun'], headword: 'bodega', base: { word: 'bodega', ipa: null, audioUrl: null } },
    };
    const getWordInfo = async (w: string): Promise<WordInfo> => ({
      ipa: null, audioUrl: null, pos: ['noun', 'verb', 'adjective'], ...pages[w],
    });
    const run = async (selection: string, answers: string[], over: Partial<HandlerDeps> = {}) => {
      const systems: string[] = [];
      const setCached = vi.fn(async () => {});
      const res = await handleRequest(
        { type: 'explainSelection', selection, context: 'x' },
        deps({ getWordInfo, setCached, callAi: async (p: AnthropicParams) => (systems.push(p.system), answers[systems.length - 1]), ...over }),
      );
      return { res, systems, setCached };
    };

    it.each([
      ['went', '原形: go\nV[I]: 行く\n説明: 過去形。', '原形: go\nV[I]: 行く\n説明: 過去形。'],
      ['children', '原形: Child\nN[C]: 子ども\n説明: 複数形。', '原形: child\nN[C]: 子ども\n説明: 複数形。'],
      ['left', 'Adj.: 左の\n説明: 左。', 'Adj.: 左の\n説明: 左。'],
      ['cut', '原形: cut\nV[T]: 切る\n説明: 過去形。', 'V[T]: 切る\n説明: 過去形。'],
    ])('%s: 原形と確かめられた行だけを残し、聞き直さない', async (selection, raw, text) => {
      const { res, systems } = await run(selection, [raw]);
      expect(systems).toHaveLength(1);
      expect(res).toEqual({ ok: true, text });
    });

    it('誤った原形（bodegas → body）は、辞書の原形を伝えたうえで聞き直す', async () => {
      const good = '原形: bodega\nN[C]: 食料雑貨店\n説明: 複数形。';
      const { res, systems } = await run('bodegas', ['原形: body\nN[C]: 体\n説明: body の複数形。', good]);
      expect(systems[0]).toContain('"bodegas" の原形は "bodega"');
      expect(systems[1]).toContain('"body" は "bodegas" の原形ではない');
      expect(res).toEqual({ ok: true, text: good });
    });

    it.each([
      ['hazing', 'haz', 'haze'],
      ['scared', 'scar', 'scare'],
      ['caring', 'car', 'care'],
    ])('%s の原形を %s と取り違えず、%s を AI に伝える', async (selection, wrong, right) => {
      const good = `原形: ${right}\nV[T]: 訳\n説明: 変化形。`;
      const { res, systems } = await run(selection, [good]);
      expect(systems[0]).toContain(`動詞 "${right}" の活用形`);
      expect(systems[0]).not.toContain(`動詞 "${wrong}"`);
      expect(res).toEqual({ ok: true, text: good });
      // 以前の版が保存した誤りは作り直す。
      const again = await run(selection, [good], { getCached: async () => `原形: ${wrong}\nV[T]: 訳\n説明: x。` });
      expect(again.res).toEqual({ ok: true, text: good });
    });

    it('聞き直しても誤っていれば、原形の行だけ除く', async () => {
      const bad = '原形: body\nN[C]: 食料雑貨店\n説明: 複数形。';
      const { res, systems } = await run('bodegas', [bad, bad]);
      expect(systems).toHaveLength(2);
      expect(res).toEqual({ ok: true, text: 'N[C]: 食料雑貨店\n説明: 複数形。' });
    });

    it("短縮（don't）の原形の行は、聞き直さずに除く", async () => {
      const { res, systems } = await run("don't", ['原形: go\nV[I]: しない\n説明: 短縮。']);
      expect(systems).toHaveLength(1);
      expect(res).toEqual({ ok: true, text: 'V[I]: しない\n説明: 短縮。' });
    });

    it('以前の版が保存した誤った原形の解説は使わずに聞き直し、正しいものはそのまま使う', async () => {
      const good = '原形: bodega\nN[C]: 食料雑貨店\n説明: 複数形。';
      const wrong = await run('bodegas', [good], { getCached: async () => '原形: body\nN[C]: 体\n説明: x。' });
      expect(wrong.res).toEqual({ ok: true, text: good });
      expect(wrong.setCached).toHaveBeenCalledWith(expect.anything(), good);
      const kept = await run('went', [], { getCached: async () => '原形: go\nV[I]: 行く\n説明: x。' });
      expect(kept.systems).toHaveLength(0);
      expect(kept.res).toEqual({ ok: true, text: '原形: go\nV[I]: 行く\n説明: x。' });
    });

    it('原形のページを読めず確かめられないときは、行を出さず保存もしない', async () => {
      const { res, systems, setCached } = await run('took', ['原形: take\nV[T]: 取る\n説明: 過去形。']);
      expect(systems).toHaveLength(1);
      expect(res).toEqual({ ok: true, text: 'V[T]: 取る\n説明: 過去形。' });
      expect(setCached).not.toHaveBeenCalled();
    });
  });

  it('引いた語に動詞がある・原形へ転送済み・活用形に見えない語では原形を引き直さない', async () => {
    const cases: [string, WordInfo][] = [
      ['walked', { ipa: null, audioUrl: null, pos: ['verb'] }],
      ['stopped', { ipa: null, audioUrl: null, pos: ['verb'], headword: 'stop' }],
      ['dirty', { ipa: null, audioUrl: null, pos: ['adjective'] }],
    ];
    for (const [selection, info] of cases) {
      const looked: string[] = [];
      let system = '';
      await handleRequest(
        { type: 'explainSelection', selection, context: 'x' },
        deps({
          getWordInfo: async (w: string) => {
            looked.push(w);
            return info;
          },
          callAi: async (p: AnthropicParams) => {
            system = p.system;
            return 'ok';
          },
        }),
      );
      expect(looked).toEqual([selection]);
      expect(system).not.toContain('の活用形');
    }
  });

  it('キャッシュがあれば辞書を引かない・フレーズでは辞書を引かない', async () => {
    const getWordInfo = vi.fn(async () => ({ ipa: null, audioUrl: null, pos: ['noun'] }));
    await handleRequest({ type: 'explainSelection', selection: 'x', context: 'y' }, deps({ getWordInfo, getCached: async () => 'cached' }));
    await handleRequest({ type: 'explainSelection', selection: 'break a leg', context: 'y' }, deps({ getWordInfo }));
    expect(getWordInfo).not.toHaveBeenCalled();
  });

  it('辞書が失敗しても解説は続ける（一時的な失敗の応答は保存しない）', async () => {
    const setCached = vi.fn(async () => {});
    const res = await handleRequest(
      { type: 'explainSelection', selection: 'word', context: 'a word' },
      deps({ getWordInfo: async () => { throw new Error('offline'); }, callAi: async () => '説明: AI_RESULT', setCached }),
    );
    expect(res).toEqual({ ok: true, text: '説明: AI_RESULT' });
    expect(setCached).not.toHaveBeenCalled();
  });

  it('辞書の応答が遅いときは待ちすぎずに解説を続け、その応答は保存しない', async () => {
    vi.useFakeTimers();
    try {
      let system = '';
      const setCached = vi.fn(async () => {});
      const pending = handleRequest(
        { type: 'explainSelection', selection: 'word', context: 'a word' },
        deps({
          getWordInfo: () => new Promise(() => {}),
          callAi: async (p: AnthropicParams) => {
            system = p.system;
            return '説明: ok';
          },
          setCached,
        }),
      );
      await vi.advanceTimersByTimeAsync(5000);
      expect(await pending).toEqual({ ok: true, text: '説明: ok' });
      expect(system).not.toContain('辞書に載っている品詞:');
      expect(system).not.toContain('Cambridge 辞書の英語の定義の候補');
      expect(setCached).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('Cambridge の定義の候補を渡し、応答の番号を原文にしてから保存して返す', async () => {
    let system = '';
    let stored = '';
    const res = await handleRequest(
      { type: 'explainSelection', selection: 'incremental', context: '$30 trillion a year incremental.' },
      deps({
        getWordInfo: async () => ({
          ipa: null,
          audioUrl: null,
          pos: ['adjective'],
          definitions: [{ pos: 'adjective', defs: ['in a series of amounts', 'happening gradually, in a series of small amounts'] }],
        }),
        callAi: async (p: AnthropicParams) => {
          system = p.system;
          return 'Adj.: 増分の・追加の | [2]\n説明: x';
        },
        setCached: async (_k: string, v: string) => {
          stored = v;
        },
      }),
    );
    expect(system).toContain('[2] (adjective) happening gradually, in a series of small amounts');
    const expected = 'Adj.: 増分の・追加の | happening gradually, in a series of small amounts\n説明: x';
    expect(res).toEqual({ ok: true, text: expected });
    expect(stored).toBe(expected);
  });

  it('番号のまま保存されていた解説は、AI に聞き直さずに辞書の原文に直して保存し直す', async () => {
    const callAi = vi.fn(async () => 'x');
    const setCached = vi.fn(async () => {});
    const cached = 'N[C/U]: 苦境・窮地 | 2\n説明: x';
    const run = (definitions?: { pos: string; defs: string[] }[]) =>
      handleRequest(
        { type: 'explainSelection', selection: 'pickle', context: "We're in a pickle." },
        deps({ getCached: async () => cached, setCached, callAi, getWordInfo: async () => ({ ipa: null, audioUrl: null, definitions }) }),
      );
    // 辞書から定義が取れないときは、保存を書き換えずにそのまま返す。
    expect(await run()).toEqual({ ok: true, text: cached });
    expect(setCached).not.toHaveBeenCalled();
    const text = 'N[C/U]: 苦境・窮地 | a difficult situation\n説明: x';
    expect(await run([{ pos: 'noun', defs: ['a small cucumber', 'a difficult situation'] }])).toEqual({ ok: true, text });
    expect(setCached).toHaveBeenCalledWith(expect.any(String), text);
    expect(callAi).not.toHaveBeenCalled();
  });

  it('名詞・動詞の品詞コードを Cambridge の文法コード（C/U・I/T）にしてから保存して返す', async () => {
    let stored = '';
    const res = await handleRequest(
      { type: 'explainSelection', selection: 'water', context: 'Water the plants.' },
      deps({
        getWordInfo: async () => ({ ipa: null, audioUrl: null, pos: ['noun', 'verb'], grammar: { noun: 'U', verb: 'I/T' } }),
        callAi: async () => 'N[C]: 水 | x\nV[T]: 水をやる | y\n説明: z',
        setCached: async (_k: string, v: string) => {
          stored = v;
        },
      }),
    );
    const expected = 'N[U]: 水 | x\nV[I/T]: 水をやる | y\n説明: z';
    expect(res).toEqual({ ok: true, text: expected });
    expect(stored).toBe(expected);
  });

  it('Cambridge に載っていない単語（WordInfo は返る）の応答は従来どおり保存する', async () => {
    const setCached = vi.fn(async () => {});
    const res = await handleRequest(
      { type: 'explainSelection', selection: 'word', context: 'a word' },
      deps({ getWordInfo: async () => ({ ipa: null, audioUrl: null }), callAi: async () => 'Adj.: 語 | a word\n説明: ok', setCached }),
    );
    expect(res).toEqual({ ok: true, text: 'Adj.: 語 | a word\n説明: ok' });
    expect(setCached).toHaveBeenCalledWith(expect.any(String), 'Adj.: 語 | a word\n説明: ok');
  });

  it('辞書に定義が無ければ候補を渡さず、応答もそのまま', async () => {
    let system = '';
    const res = await handleRequest(
      { type: 'explainSelection', selection: 'word', context: 'a word' },
      deps({
        getWordInfo: async () => ({ ipa: null, audioUrl: null, pos: ['noun'] }),
        callAi: async (p: AnthropicParams) => {
          system = p.system;
          return 'N[C]: 語 | a unit of language';
        },
      }),
    );
    expect(system).not.toContain('Cambridge 辞書の英語の定義の候補');
    expect(res).toEqual({ ok: true, text: 'N[C]: 語 | a unit of language' });
  });

  it('1単語の解説で形式を無視した断り文が返ったら聞き直し、形式どおりの応答を保存して返す', async () => {
    const setCached = vi.fn(async () => {});
    const callAi = vi
      .fn<HandlerDeps['callAi']>()
      .mockResolvedValueOnce("I'm sorry, but I can't follow the output format this request requires.")
      .mockResolvedValueOnce('Adv.: 下へ | [1]\n説明: 賛成だという意味。');
    const res = await handleRequest(
      { type: 'explainSelection', selection: 'down', context: "I'm down with that." },
      deps({ callAi, setCached, getWordInfo: async () => ({ ipa: null, audioUrl: null, pos: ['adverb'] }) }),
    );
    expect(callAi).toHaveBeenCalledTimes(2);
    expect(res).toEqual({ ok: true, text: 'Adv.: 下へ | [1]\n説明: 賛成だという意味。' });
    expect(setCached).toHaveBeenCalledWith(expect.any(String), 'Adv.: 下へ | [1]\n説明: 賛成だという意味。');
  });

  it('訳語が「…」で説明が出力の形式についての文だけなら聞き直す', async () => {
    const callAi = vi
      .fn<HandlerDeps['callAi']>()
      .mockResolvedValueOnce('adv: …\n説明: 品詞行の形式に従い、字幕の文脈を踏まえて出力します。')
      .mockResolvedValueOnce('Adv.: 正面から | [1]\n説明: 正面からぶつかる様子。');
    const res = await handleRequest(
      { type: 'explainSelection', selection: 'head-on', context: 'They collided head-on.' },
      deps({ callAi, getWordInfo: async () => ({ ipa: null, audioUrl: null, pos: ['adverb'] }) }),
    );
    expect(callAi).toHaveBeenCalledTimes(2);
    expect(res).toMatchObject({ ok: true, text: expect.stringContaining('正面から') });
  });

  describe('訳語の代わりに「該当なし」と書いた応答（hamper が名詞の字幕で「V[T] 該当なし」だけが出た）', () => {
    const hamper: WordInfo = {
      ipa: null,
      audioUrl: null,
      pos: ['verb', 'noun'],
      definitions: [
        { pos: 'verb', defs: ['to prevent someone doing something easily'] },
        { pos: 'noun', defs: ['a large, rectangular container with a lid'] },
      ],
      grammar: { noun: 'C', verb: 'T' },
    };
    const req = { type: 'explainSelection', selection: 'hamper', context: 'Put it in the hamper.' } as const;
    const bad = 'V[T]: 該当なし\n説明: 対象の文脈では名詞として使われており、洗濯かごのこと。';

    it('その点を伝えて聞き直し、直った応答を保存して返す', async () => {
      const good = 'V[T]: 妨げる | [1]\nN[C]: ふた付きのかご | [2]\n説明: 洗濯かごのこと。';
      const callAi = vi.fn<(p: AnthropicParams) => Promise<string>>().mockResolvedValueOnce(bad).mockResolvedValueOnce(good);
      const setCached = vi.fn(async () => {});
      const res = await handleRequest(req, deps({ callAi, setCached, getWordInfo: async () => hamper }));
      const text =
        'V[T]: 妨げる | to prevent someone doing something easily\n' +
        'N[C]: ふた付きのかご | a large, rectangular container with a lid\n説明: 洗濯かごのこと。';
      expect(res).toEqual({ ok: true, text });
      expect(callAi).toHaveBeenCalledTimes(2);
      expect(callAi.mock.calls[0][0].system).not.toContain('前回の応答');
      expect(callAi.mock.calls[1][0].system).toContain('前回の応答');
      expect(setCached).toHaveBeenCalledWith(expect.any(String), text);
    });

    it('聞き直しても直らなければ、説明は返すが保存しない', async () => {
      const callAi = vi.fn(async () => bad);
      const setCached = vi.fn(async () => {});
      const res = await handleRequest(req, deps({ callAi, setCached, getWordInfo: async () => hamper }));
      expect(res).toEqual({ ok: true, text: bad });
      expect(callAi).toHaveBeenCalledTimes(2);
      expect(setCached).not.toHaveBeenCalled();
    });
  });

  it('聞き直しても形式どおりでなければ、断り文を意味として返さず保存もしない', async () => {
    const setCached = vi.fn(async () => {});
    const callAi = vi.fn<HandlerDeps['callAi']>(async () => "I'm sorry, but I can't follow the output format.");
    const res = await handleRequest(
      { type: 'explainSelection', selection: 'down', context: "I'm down with that." },
      deps({ callAi, setCached, getWordInfo: async () => ({ ipa: null, audioUrl: null, pos: ['adverb'] }) }),
    );
    expect(callAi).toHaveBeenCalledTimes(2);
    expect(res).toEqual({ ok: false, code: 'UNKNOWN', error: expect.stringContaining('形式') });
    expect(setCached).not.toHaveBeenCalled();
  });

  it('handles lookupWord without an API key and returns word info', async () => {
    const res = await handleRequest(
      { type: 'lookupWord', text: 'resilient' },
      deps({
        getSettings: async () => DEFAULT_SETTINGS, // キーなし
        getWordInfo: async () => ({ ipa: '/rɪˈzɪliənt/', audioUrl: 'https://x/r-us.mp3' }),
      }),
    );
    expect(res).toEqual({
      ok: true,
      kind: 'word',
      ipa: '/rɪˈzɪliənt/',
      audioUrl: 'https://x/r-us.mp3',
    });
  });

  it('lookupWord は Cambridge で引いた見出し語が違えば headword として返す（strips → strip）', async () => {
    const res = await handleRequest(
      { type: 'lookupWord', text: 'strips' },
      deps({
        getSettings: async () => DEFAULT_SETTINGS,
        getWordInfo: async () => ({ ipa: 'strɪp', audioUrl: 'https://x/strip.mp3', headword: 'strip' }),
      }),
    );
    expect(res).toEqual({ ok: true, kind: 'word', ipa: 'strɪp', audioUrl: 'https://x/strip.mp3', headword: 'strip' });
  });

  it('lookupWord returns nulls for a phrase without calling getWordInfo', async () => {
    let called = false;
    const res = await handleRequest(
      { type: 'lookupWord', text: 'break a leg' },
      deps({
        getWordInfo: async () => {
          called = true;
          return { ipa: 'x', audioUrl: 'y' };
        },
      }),
    );
    expect(res).toEqual({ ok: true, kind: 'word', ipa: null, audioUrl: null });
    expect(called).toBe(false);
  });

  it('playAudio plays via offscreen and reports played=true (no API key needed)', async () => {
    let playedUrl = '';
    const res = await handleRequest(
      { type: 'playAudio', url: 'https://x/a.mp3' },
      deps({
        getSettings: async () => DEFAULT_SETTINGS, // キーなし
        playOffscreenAudio: async (u: string) => {
          playedUrl = u;
        },
      }),
    );
    expect(res).toEqual({ ok: true, kind: 'audio', played: true });
    expect(playedUrl).toBe('https://x/a.mp3');
  });

  it('playAudio with empty url reports played=false', async () => {
    let called = false;
    const res = await handleRequest(
      { type: 'playAudio', url: '' },
      deps({
        playOffscreenAudio: async () => {
          called = true;
        },
      }),
    );
    expect(res).toEqual({ ok: true, kind: 'audio', played: false });
    expect(called).toBe(false);
  });

  it('explainSentence asks the AI about the whole sentence and stores it', async () => {
    let received: AnthropicParams | null = null;
    let stored: [string, string] | null = null;
    const res = await handleRequest(
      { type: 'explainSentence', text: 'I could eat a horse.' },
      deps({
        callAi: async (p: AnthropicParams) => {
          received = p;
          return '説明: 解説。\n訳: 和訳';
        },
        setCached: async (k: string, v: string) => {
          stored = [k, v];
        },
      }),
    );
    expect(res).toEqual({ ok: true, text: '説明: 解説。\n訳: 和訳' });
    expect(received!.user).toContain('I could eat a horse.');
    expect(received!.system).toContain('訳:');
    expect(stored![1]).toBe('説明: 解説。\n訳: 和訳');
  });

  it('explainSentence は和訳の行が無い応答を1回だけ聞き直し、直らなければ保存しない', async () => {
    const req = { type: 'explainSentence', text: 'Run.' } as const;
    const good = '説明: 解説。\n訳: 走れ。';
    const setCached = vi.fn(async () => {});
    const fixed = vi.fn<(p: AnthropicParams) => Promise<string>>().mockResolvedValueOnce('説明: 解説。').mockResolvedValueOnce(good);
    expect(await handleRequest(req, deps({ callAi: fixed, setCached }))).toEqual({ ok: true, text: good });
    expect(setCached).toHaveBeenCalledTimes(1);
    const never = vi.fn(async () => '説明: 解説。');
    expect(await handleRequest(req, deps({ callAi: never, setCached }))).toEqual({ ok: true, text: '説明: 解説。' });
    expect(never).toHaveBeenCalledTimes(2);
    expect(setCached).toHaveBeenCalledTimes(1);
  });

  describe('和訳の欄に説明が混ざった応答（「前後の字幕とつなげると、「…」という意味になります。」と出た）', () => {
    const req = { type: 'explainSentence', text: 'the operatives who run those investigations' } as const;
    const bad = '訳: 前後の字幕とつなげると、「それらの捜査を行う工作員たちは」という意味になります。\n説明: 解説。';
    const good = '訳: それらの捜査を行う工作員たちは\n説明: 解説。';

    it('その点を伝えて聞き直し、直った応答を保存して返す', async () => {
      const callAi = vi.fn<(p: AnthropicParams) => Promise<string>>().mockResolvedValueOnce(bad).mockResolvedValueOnce(good);
      const setCached = vi.fn(async () => {});
      expect(await handleRequest(req, deps({ callAi, setCached }))).toEqual({ ok: true, text: good });
      expect(callAi).toHaveBeenCalledTimes(2);
      expect(callAi.mock.calls[1][0].system).toContain('前回の応答');
      expect(setCached).toHaveBeenCalledWith(expect.any(String), good);
    });

    it('保存済みの応答に混ざっていれば、使わずに聞き直して保存し直す', async () => {
      const callAi = vi.fn(async () => good);
      const setCached = vi.fn(async () => {});
      expect(await handleRequest(req, deps({ callAi, setCached, getCached: async () => bad }))).toEqual({ ok: true, text: good });
      expect(callAi).toHaveBeenCalledTimes(1);
      expect(setCached).toHaveBeenCalledWith(expect.any(String), good);
    });

    it('聞き直しても直らなければ保存しない', async () => {
      const callAi = vi.fn(async () => bad);
      const setCached = vi.fn(async () => {});
      expect(await handleRequest(req, deps({ callAi, setCached }))).toEqual({ ok: true, text: bad });
      expect(callAi).toHaveBeenCalledTimes(2);
      expect(setCached).not.toHaveBeenCalled();
    });
  });

  it('explainSentence returns the cached value without calling the AI', async () => {
    let aiCalled = false;
    const res = await handleRequest(
      { type: 'explainSentence', text: 'Hello' },
      deps({
        getCached: async () => 'CACHED_S',
        callAi: async () => {
          aiCalled = true;
          return 'x';
        },
      }),
    );
    expect(res).toEqual({ ok: true, text: 'CACHED_S' });
    expect(aiCalled).toBe(false);
  });
});

describe('subscription routing', () => {
  it.each(['ping', 'translateLine', 'explainSentence', 'explainSelection'] as const)('routes %s without API key and never passes it to native', async type => {
    const callAi = vi.fn();
    const callSubscription = vi.fn<HandlerDeps['callSubscription']>(async () => '説明: NATIVE');
    const res = await handleRequest(
      { type, text: 'Hi', selection: 'Hi', context: 'Hi' },
      deps({ getSettings: async () => ({ ...DEFAULT_SETTINGS, provider: 'claude-subscription' }), callAi, callSubscription }),
      { tabId: 42 },
    );
    expect(res).toEqual({ ok: true, text: '説明: NATIVE' });
    expect(callAi).not.toHaveBeenCalled();
    expect(callSubscription.mock.calls[0]![0]).not.toHaveProperty('apiKey');
    expect(callSubscription).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ tabId: 42, kind: type === 'translateLine' ? 'translation' : 'interactive' }));
  });
  it('does not dispatch or return cached data after context invalidation during async cache read', async () => {
    let current = true;
    const callSubscription = vi.fn();
    const res = await handleRequest({ type: 'translateLine', text: 'Hi' }, deps({
      getSettings: async () => ({ ...DEFAULT_SETTINGS, provider: 'claude-subscription' }),
      getCached: async () => { current = false; return 'STALE'; }, callSubscription,
    }), { isCurrent: () => current });
    expect(res).toMatchObject({ ok: false, code: 'CANCELED' });
    expect(callSubscription).not.toHaveBeenCalled();
  });
});

it('rejects an unsupported provider without falling back to paid API', async () => {
  const callAi = vi.fn();
  const result = await handleRequest({ type: 'ping' }, deps({ getSettings: async () => ({ ...DEFAULT_SETTINGS, apiKey: 'saved', provider: 'unknown' as never }), callAi }));
  expect(result).toMatchObject({ ok: false, code: 'UNKNOWN' });
  expect(callAi).not.toHaveBeenCalled();
});

it('does not cache an AI result after the context changes', async () => {
  let current = true;
  const setCached = vi.fn();
  const result = await handleRequest({ type: 'translateLine', text: 'hello' }, deps({ callAi: async () => { current = false; return 'stale'; }, setCached }), { isCurrent: () => current });
  expect(result).toMatchObject({ code: 'CANCELED' });
  expect(setCached).not.toHaveBeenCalled();
});

describe('データ送信の同意', () => {
  it.each(['ping', 'login', 'translateLine', 'explainSentence', 'explainSelection', 'lookupWord', 'playAudio'] as const)(
    '同意前は %s で外部へ何も送らない', async (type) => {
      const spies = {
        callAi: vi.fn(), callSubscription: vi.fn(), getWordInfo: vi.fn(),
        playOffscreenAudio: vi.fn(), loginSubscription: vi.fn(),
      };
      for (const provider of ['anthropic', 'claude-subscription'] as const) {
        const res = await handleRequest(
          { type, text: 'Hi', selection: 'Hi', context: 'Hi', url: 'https://x/a.mp3' } as never,
          deps({ getSettings: async () => ({ ...INITIAL_SETTINGS, apiKey: 'sk-ant', provider }), ...spies }),
        );
        if (type !== 'lookupWord' && type !== 'playAudio') expect(res).toMatchObject({ ok: false, code: 'NO_CONSENT' });
      }
      for (const spy of Object.values(spies)) expect(spy).not.toHaveBeenCalled();
    });
  it('初期設定は未同意', () => {
    expect(INITIAL_SETTINGS.dataConsent).toBe(false);
  });
});

describe('askLine（字幕についての質問）', () => {
  const ask = {
    type: 'askLine' as const,
    question: 'なぜ would？',
    text: "I'd take a rain check.",
    selection: 'rain check',
    explanation: '訳: またの機会',
    before: ['Dinner?'],
    history: [{ question: '前の質問', answer: '前の答え' }],
  };

  it('質問・字幕・語句・前後の字幕・解説・前のやり取りを渡し、太字の記号を外して返す。保存はしない', async () => {
    const setCached = vi.fn(async () => {});
    const getCached = vi.fn(async () => 'CACHED');
    const callAi = vi.fn(async (_: AnthropicParams) => '**仮定法**です。');
    const res = await handleRequest(ask, deps({ callAi, setCached, getCached }));
    expect(res).toEqual({ ok: true, text: '仮定法です。' });
    const { user } = callAi.mock.calls[0]![0];
    for (const part of [ask.question, ask.text, ask.selection, ask.explanation, 'Dinner?', '前の質問', '前の答え']) {
      expect(user).toContain(part);
    }
    expect(user.endsWith(`質問: ${ask.question}`)).toBe(true);
    expect(getCached).not.toHaveBeenCalled();
    expect(setCached).not.toHaveBeenCalled();
  });

  it('サブスク接続では操作による依頼として送る', async () => {
    const callSubscription = vi.fn(async () => '答え');
    await handleRequest(ask, deps({
      getSettings: async () => ({ ...DEFAULT_SETTINGS, provider: 'claude-subscription' }),
      callSubscription,
    }), { tabId: 3 });
    expect(callSubscription).toHaveBeenCalledWith(expect.anything(), { kind: 'interactive', tabId: 3, retry: false });
  });

  it('送信に同意するまで送らない', async () => {
    const callAi = vi.fn(async () => 'x');
    const res = await handleRequest(ask, deps({ callAi, getSettings: async () => ({ ...INITIAL_SETTINGS, apiKey: 'k' }) }));
    expect(res).toMatchObject({ ok: false, code: 'NO_CONSENT' });
    expect(callAi).not.toHaveBeenCalled();
  });
});
