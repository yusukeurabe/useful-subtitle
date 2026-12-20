import { describe, it, expect } from 'vitest';
import { createTranscriptRecorder, createRollingTranscriptRecorder } from '../src/content/transcriptRecorder';

describe('createTranscriptRecorder — 履歴へ記録すべきかの判定', () => {
  it('最初の字幕は時刻に関わらず記録する', () => {
    expect(createTranscriptRecorder().shouldRecord(0)).toBe(true);
    expect(createTranscriptRecorder().shouldRecord(42.5)).toBe(true);
  });

  it('再生位置が前進する字幕は記録する', () => {
    const r = createTranscriptRecorder();
    expect(r.shouldRecord(0)).toBe(true);
    expect(r.shouldRecord(5)).toBe(true);
    expect(r.shouldRecord(10.2)).toBe(true);
  });

  it('記録済み地点まで巻き戻して再生した字幕は記録しない（履歴クリックでの巻き戻し）', () => {
    const r = createTranscriptRecorder();
    [10, 30, 60].forEach((t) => r.shouldRecord(t)); // 0..60 を視聴済み（最大 60）

    // 30 の場面へ戻って 60 まで再生し直す → すべて重複なので記録しない
    expect(r.shouldRecord(30)).toBe(false);
    expect(r.shouldRecord(45)).toBe(false);
    expect(r.shouldRecord(60)).toBe(false);
  });

  it('手動シークバーで巻き戻した分も記録せず、追い越したら記録を再開する', () => {
    const r = createTranscriptRecorder();
    [0, 50, 100].forEach((t) => r.shouldRecord(t)); // 最大 100 まで視聴済み

    // 手動で 20 へ巻き戻して再視聴 → 記録済み範囲は抑制
    expect(r.shouldRecord(20)).toBe(false);
    expect(r.shouldRecord(80)).toBe(false);
    expect(r.shouldRecord(100)).toBe(false);

    // 記録済み地点(100)を追い越したら新規視聴として記録を再開
    expect(r.shouldRecord(101)).toBe(true);
    expect(r.shouldRecord(130)).toBe(true);
  });

  it('同一時刻での再発火は重複とみなして記録しない', () => {
    const r = createTranscriptRecorder();
    expect(r.shouldRecord(10)).toBe(true);
    expect(r.shouldRecord(10)).toBe(false);
  });

  it('先へ飛ばした後に、飛ばした区間へ戻って見た字幕は記録する（回帰: リストに出ない）', () => {
    const r = createTranscriptRecorder();
    [5, 8].forEach((t) => r.shouldRecord(t)); // 冒頭を少し視聴
    r.breakRange(); // シークバーで先へ飛ばす
    [1200, 1205].forEach((t) => r.shouldRecord(t));
    r.breakRange(); // 飛ばした所へ戻る

    // 一度も再生していない区間なので新規として記録する
    expect(r.shouldRecord(10)).toBe(true);
    expect(r.shouldRecord(600)).toBe(true);
    // 冒頭・飛ばした先の視聴済み区間に入ったら重複なので記録しない
    expect(r.shouldRecord(1200)).toBe(false);
    expect(r.shouldRecord(1203)).toBe(false);
    expect(r.shouldRecord(6)).toBe(false);
    // どの区間も越えた先は新規
    expect(r.shouldRecord(1206)).toBe(true);
  });

  it('reset() でフロンティアが初期化され、新しい動画（小さい時刻）でも記録を再開する', () => {
    const r = createTranscriptRecorder();
    [600, 1800, 3600].forEach((t) => r.shouldRecord(t)); // 別エピソードを最後まで視聴

    // エピソード切替（loadstart 等）でリセット
    r.reset();

    // 新エピソードは時刻 0 付近から始まるが、記録済み最大(3600)に抑制されず記録する
    expect(r.shouldRecord(5)).toBe(true);
    expect(r.shouldRecord(12)).toBe(true);
  });

  it('巻き戻した先から再生し直して、記録済み区間の手前で同じ字幕が出ても記録しない（回帰: 同じ字幕が溜まる）', () => {
    const r = createTranscriptRecorder();
    // 字幕の途中（30.2）へ着地して見始めたので、A は頭より少し後の時刻で記録されている
    expect(r.shouldRecord(30.2, 'Where are you going?')).toBe(true);
    expect(r.shouldRecord(33, 'To the station.')).toBe(true);
    r.breakRange(); // 少し前へ巻き戻す
    expect(r.shouldRecord(26, 'Wait a second.')).toBe(true); // 前は見ていない字幕
    // 同じ A が頭（30.0）から出る。区間の手前なので時刻では弾けないが、文面で同じと分かる
    expect(r.shouldRecord(30.0, 'Where are you going?')).toBe(false);
    expect(r.shouldRecord(33, 'To the station.')).toBe(false);
  });

  it('動画の読み込みで区間を忘れても、履歴に残っている字幕は二重に記録しない', () => {
    const r = createTranscriptRecorder();
    expect(r.shouldRecord(10, 'Hi.')).toBe(true);
    r.restartCoverage();
    expect(r.shouldRecord(10.05, 'hi')).toBe(false); // 大小文字・句読点の違いは同じ字幕
    expect(r.shouldRecord(12, 'How are you?')).toBe(true);
  });

  it('続けて再生中に同じ台詞がもう一度出たとき・遠い場面の同じ台詞は記録する', () => {
    const r = createTranscriptRecorder();
    expect(r.shouldRecord(5, 'No.')).toBe(true);
    expect(r.shouldRecord(8, 'No.')).toBe(true);
    r.breakRange();
    expect(r.shouldRecord(100, 'No.')).toBe(true);
  });

  it('reset() では記録済みの字幕も忘れる（履歴の消去後は同じ字幕も記録する）', () => {
    const r = createTranscriptRecorder();
    expect(r.shouldRecord(10, 'Hi.')).toBe(true);
    r.reset();
    expect(r.shouldRecord(10, 'Hi.')).toBe(true);
  });
});

describe('YouTube の途中字幕の統合', () => {
  it('同じ時刻の追記・大小文字・句読点の変更をまとめ、短い途中表示には戻さない', () => {
    const r = createRollingTranscriptRecorder();
    expect(r.record('good', 10)).toEqual({ id: 1, english: 'good', videoTime: 10 });
    expect(r.record('Good morning,', 10)).toEqual({ id: 1, english: 'Good morning,', videoTime: 10 });
    expect(r.record('Good morning.', 10.2)?.id).toBe(1);
    expect(r.record('Good', 10.3)).toBeNull();
    expect(r.record('Good morning, everyone', 10.4)).toEqual({ id: 1, english: 'Good morning, everyone', videoTime: 10 });
  });

  it('異なる文・単語境界・間の空いた同じ台詞を別の行にする', () => {
    const r = createRollingTranscriptRecorder();
    expect(r.record('Go', 1)?.id).toBe(1);
    expect(r.record('Good morning', 1.5)?.id).toBe(2);
    expect(r.record('Good morning', 6)?.id).toBe(3);
    expect(r.record('We are leaving', 6.5)?.id).toBe(4);
  });

  it('巻き戻し・明示的なシークで過去行を書き換えず、リセット後に ID を再利用しない', () => {
    const r = createRollingTranscriptRecorder();
    r.record('Good morning', 10);
    r.record('Good morning everyone', 11);
    expect(r.record('Good', 10)).toBeNull();
    expect(r.record('Good morning everyone', 11)).toBeNull();
    expect(r.record('Next', 12)?.id).toBe(2);
    r.breakSequence();
    expect(r.record('Next stop', 13)?.id).toBe(3);
    r.reset();
    expect(r.record('New video', 0)).toEqual({ id: 4, english: 'New video', videoTime: 0 });
  });

  it('先へ飛ばした後に、飛ばした区間へ戻って見た字幕は記録する（回帰: リストに出ない）', () => {
    const r = createRollingTranscriptRecorder();
    expect(r.record('Intro line', 5)?.id).toBe(1);
    r.breakSequence(); // シーク（先へ）
    expect(r.record('Late line', 1200)?.id).toBe(2);
    r.breakSequence(); // シーク（戻る）
    expect(r.record('Skipped line', 10)).toEqual({ id: 3, english: 'Skipped line', videoTime: 10 });
    expect(r.record('Another line', 12)?.id).toBe(4);
    // 視聴済み区間へ入ったら記録しない（続きの行でも重複させない）
    expect(r.record('Late line', 1200)).toBeNull();
  });
  it('巻き戻し後、記録済み区間の手前で同じ行が途中表示から出ても記録しない（回帰: 同じ字幕が溜まる）', () => {
    const r = createRollingTranscriptRecorder();
    expect(r.record('Good morning', 30.2)?.id).toBe(1);
    expect(r.record('Good morning everyone', 30.6)?.id).toBe(1);
    r.breakSequence(); // 少し前へ巻き戻す
    expect(r.record('Earlier line', 25)?.id).toBe(2);
    expect(r.record('Good', 30.0)).toBeNull();
    expect(r.record('Good morning', 30.1)).toBeNull();
    expect(r.record('Next line', 34)?.id).toBe(3);
  });
});

describe('createTranscriptRecorder.recordLines — 同時に出た複数の字幕', () => {
  it('同じ時刻に出た 2 つの字幕はどちらも記録する（shouldRecord だと 2 つ目が視聴済みで落ちる）', () => {
    const r = createTranscriptRecorder();
    expect(r.recordLines(5.2, ['Previously on lost...', 'Hey, Locke.'])).toEqual(['Previously on lost...', 'Hey, Locke.']);
    expect(r.recordLines(8.9, ['When they get rescued,'])).toEqual(['When they get rescued,']);
  });

  it('巻き戻して同じ場面を見直したときは、どちらも記録しない', () => {
    const r = createTranscriptRecorder();
    r.recordLines(5.2, ['Previously on lost...', 'Hey, Locke.']);
    r.recordLines(20, ['Later line']);
    r.breakRange();
    expect(r.recordLines(5.2, ['Previously on lost...', 'Hey, Locke.'])).toEqual([]);
  });

  it('別の区間で記録済みの字幕だけを落とし、新しい字幕は記録する', () => {
    const r = createTranscriptRecorder();
    r.recordLines(10, ['Old line']);
    r.breakRange();
    expect(r.recordLines(12, ['Old line', 'New line'])).toEqual(['New line']);
  });

  it('空なら何も記録せず、視聴済み区間も広げない', () => {
    const r = createTranscriptRecorder();
    expect(r.recordLines(3, [])).toEqual([]);
    expect(r.shouldRecord(3, 'First')).toBe(true);
  });
});
