// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { createTitleSwitchDetector, readPrimeTitleLabel } from '../src/content/contentIdentity';

const SEASON = '0P9CCXWK5VSHK9AZDKVWP6NCPL';

describe('checkLabel — プレイヤーの「番組名＋話」で切替を判定', () => {
  it('最初に見えたラベルは基準にするだけで、切替にしない', () => {
    const d = createTitleSwitchDetector();
    expect(d.checkLabel('Lost / S2 E3 Orientation')).toBe(false);
  });

  it('同じラベルが何度見えても切替にしない（コントロールの出し入れ）', () => {
    const d = createTitleSwitchDetector();
    d.checkLabel('Lost / S2 E3 Orientation');
    expect(d.checkLabel('Lost / S2 E3 Orientation')).toBe(false);
    expect(d.checkLabel(null)).toBe(false); // コントロールが消えて読めない
    expect(d.checkLabel('Lost / S2 E3 Orientation')).toBe(false);
  });

  it('尺がまったく同じ話でも、ラベルが変われば切替にする', () => {
    const d = createTitleSwitchDetector();
    d.check({ id: SEASON, durationRaw: 2642 });
    d.checkLabel('Lost / S2 E4 Everybody Hates Hugo');
    expect(d.check({ id: SEASON, durationRaw: 2642 })).toBe(false); // 尺では見分けられない
    expect(d.checkLabel('Lost / S2 E9 What Kate Did')).toBe(true);
    expect(d.checkLabel('Lost / S2 E9 What Kate Did')).toBe(false); // 一度だけ
  });

  it('空白の違いは同じラベルとみなす', () => {
    const d = createTitleSwitchDetector();
    d.checkLabel('Lost / S2 E3  Orientation');
    expect(d.checkLabel(' Lost / S2 E3 Orientation ')).toBe(false);
  });

  it('尺で切替を検知した後も、ラベルの基準は新しい話のラベルが見えるまで前の話のまま', () => {
    // 新しい話のラベルが見えたときにもう一度 true になる。呼び出し側は直近の読み込み以降の行を
    // 残して消すので、尺で消した後なら何も消えない。前の話のラベルの描き残しでは true にならない。
    const d = createTitleSwitchDetector();
    d.check({ id: SEASON, durationRaw: 2641 });
    d.checkLabel('Lost / S2 E3 Orientation');
    expect(d.check({ id: SEASON, durationRaw: 2642 })).toBe(true); // 尺で切替を検知
    expect(d.checkLabel('Lost / S2 E3 Orientation')).toBe(false); // 前の話のラベルの描き残し
    expect(d.checkLabel('Lost / S2 E4 Everybody Hates Hugo')).toBe(true);
    expect(d.checkLabel('Lost / S2 E4 Everybody Hates Hugo')).toBe(false);
    expect(d.checkLabel('Lost / S2 E3 Orientation')).toBe(true); // 第3話へ戻った
  });
});

describe('readPrimeTitleLabel — プレイヤー左上の番組名と話を読む', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('番組名と話をつないで返す', () => {
    document.body.innerHTML = `
      <div class="atvwebplayersdk-player-container">
        <div><h1 class="atvwebplayersdk-title-text">Lost</h1>
          <div class="atvwebplayersdk-episode-timing-container">
            <span class="atvwebplayersdk-episode-info">S2 E4 Everybody Hates Hugo</span>
          </div></div>
      </div>`;
    expect(readPrimeTitleLabel(document)).toBe('Lost / S2 E4 Everybody Hates Hugo');
  });

  it('映画など話の表示が無ければ番組名だけを返す', () => {
    document.body.innerHTML = '<h1 class="atvwebplayersdk-title-text">Inception</h1>';
    expect(readPrimeTitleLabel(document)).toBe('Inception');
  });

  it('コントロールが消えていて何も無ければ null', () => {
    document.body.innerHTML = '<div class="atvwebplayersdk-player-container"></div>';
    expect(readPrimeTitleLabel(document)).toBeNull();
  });

  it('「次のエピソード」カードの中の表示は読まない', () => {
    document.body.innerHTML = `
      <div class="atvwebplayersdk-nextupcard-wrapper">
        <h1 class="atvwebplayersdk-title-text">Lost</h1>
        <span class="atvwebplayersdk-episode-info">S2 E5 ...And Found</span>
      </div>`;
    expect(readPrimeTitleLabel(document)).toBeNull();
  });
});
