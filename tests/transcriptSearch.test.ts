import { describe, it, expect } from 'vitest';
import { findMatches, stepMatch } from '../src/content/transcriptSearch';

describe('findMatches', () => {
  it('大文字小文字を区別せず部分一致で、行と位置を返す', () => {
    expect(findMatches(['I Run fast', 'nothing', 'rerun it'], 'run')).toEqual([
      { row: 0, start: 2, end: 5 },
      { row: 2, start: 2, end: 5 },
    ]);
  });
  it('1 行に複数あればそれぞれ数える（重ならない）', () => {
    expect(findMatches(['aaaa'], 'aa')).toEqual([
      { row: 0, start: 0, end: 2 },
      { row: 0, start: 2, end: 4 },
    ]);
  });
  it('前後の空白を除き、空なら何も返さない', () => {
    expect(findMatches(['look up there'], '  look up ')).toEqual([{ row: 0, start: 0, end: 7 }]);
    expect(findMatches(['abc'], '   ')).toEqual([]);
  });
  it('一致なしは空配列', () => {
    expect(findMatches(['abc'], 'xyz')).toEqual([]);
  });
});

describe('stepMatch', () => {
  it('次・前へ進み、端では反対の端へ回る', () => {
    expect(stepMatch(0, 3, 1)).toBe(1);
    expect(stepMatch(2, 3, 1)).toBe(0);
    expect(stepMatch(0, 3, -1)).toBe(2);
  });
  it('未選択(-1)からは次＝先頭、前＝末尾。0 件は -1', () => {
    expect(stepMatch(-1, 3, 1)).toBe(0);
    expect(stepMatch(-1, 3, -1)).toBe(2);
    expect(stepMatch(0, 0, 1)).toBe(-1);
  });
});
