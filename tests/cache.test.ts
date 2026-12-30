import { describe, it, expect } from 'vitest';
import { makeCacheKey, getCached, setCached } from '../src/background/cache';

const model = 'claude-haiku-4-5-20251001';

describe('makeCacheKey', () => {
  it('is deterministic for the same input', () => {
    const a = makeCacheKey({ type: 'translateLine', text: 'Hello' }, model, 'ja');
    const b = makeCacheKey({ type: 'translateLine', text: 'Hello' }, model, 'ja');
    expect(a).toBe(b);
  });

  it('同じ字幕でも、前後の字幕が違えば和訳を別に保存する', () => {
    const key = (before: string[]) => makeCacheKey({ type: 'translateLine', text: 'Right.', before }, model, 'ja');
    expect(key(['Turn left?'])).not.toBe(key(['You lied to me.']));
  });

  it('differs between translateLine and explainSelection', () => {
    const t = makeCacheKey({ type: 'translateLine', text: 'run' }, model, 'ja');
    const e = makeCacheKey(
      { type: 'explainSelection', selection: 'run', context: 'run' },
      model,
      'ja',
    );
    expect(t).not.toBe(e);
  });

  it('differs when the explanation language changes', () => {
    const ja = makeCacheKey(
      { type: 'explainSelection', selection: 'run', context: 'I run' },
      model,
      'ja',
    );
    const en = makeCacheKey(
      { type: 'explainSelection', selection: 'run', context: 'I run' },
      model,
      'en',
    );
    expect(ja).not.toBe(en);
  });

  it('differs between explainSentence and the others, prefixed with s', () => {
    const s = makeCacheKey({ type: 'explainSentence', text: 'run' }, model, 'ja');
    const t = makeCacheKey({ type: 'translateLine', text: 'run' }, model, 'ja');
    const e = makeCacheKey(
      { type: 'explainSelection', selection: 'run', context: 'run' },
      model,
      'ja',
    );
    expect(s).not.toBe(t);
    expect(s).not.toBe(e);
    expect(s.startsWith('s')).toBe(true);
  });

  it('explainSentence key differs when the language changes', () => {
    const ja = makeCacheKey({ type: 'explainSentence', text: 'run' }, model, 'ja');
    const en = makeCacheKey({ type: 'explainSentence', text: 'run' }, model, 'en');
    expect(ja).not.toBe(en);
  });

  // 解説プロンプトの形式を変えたとき、過去キャッシュが混ざらないようバージョン付きキーになる。
  it('explainSelection key carries a prompt-version segment after the prefix', () => {
    const key = makeCacheKey(
      { type: 'explainSelection', selection: 'run', context: 'I run' },
      model,
      'ja',
    );
    const [prefix, version] = key.split('␟');
    expect(prefix).toBe('e');
    expect(version).toMatch(/^v\d+$/);
  });
});

describe('cache store', () => {
  it('returns undefined for a missing key', async () => {
    expect(await getCached('missing-key')).toBeUndefined();
  });

  it('round-trips a stored value', async () => {
    await setCached('round-trip-key', 'value-1');
    expect(await getCached('round-trip-key')).toBe('value-1');
  });
});

it('separates every request by provider and language', () => {
  const req = { type: 'translateLine', text: 'Hi' } as const;
  expect(makeCacheKey(req, model, 'ja', 'anthropic')).not.toBe(makeCacheKey(req, model, 'ja', 'claude-subscription'));
  expect(makeCacheKey(req, model, 'ja', 'claude-subscription')).not.toBe(makeCacheKey(req, model, 'en', 'claude-subscription'));
});

describe('makeCacheKey with neighboring captions', () => {
  const model = 'claude-haiku';
  it('前後の字幕が違えば別のキーになる', () => {
    const base = { type: 'explainSelection' as const, selection: 'take', context: "I'm gonna take" };
    const none = makeCacheKey(base, model, 'ja');
    const next = makeCacheKey({ ...base, after: ['a rain check.'] }, model, 'ja');
    const prev = makeCacheKey({ ...base, before: ['a rain check.'] }, model, 'ja');
    expect(new Set([none, next, prev]).size).toBe(3);
    const s1 = makeCacheKey({ type: 'explainSentence', text: 'x' }, model, 'ja');
    const s2 = makeCacheKey({ type: 'explainSentence', text: 'x', after: ['y'] }, model, 'ja');
    expect(s1).not.toBe(s2);
  });

  it('explainSentence キーもプロンプトのバージョンを持つ', () => {
    const [prefix, version] = makeCacheKey({ type: 'explainSentence', text: 'x' }, model, 'ja').split('␟');
    expect(prefix).toBe('s');
    expect(version).toMatch(/^v\d+$/);
  });
});
