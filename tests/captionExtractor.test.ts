// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { pickCaptionLines, pickCaptionText } from '../src/content/captionExtractor';

const SEL = ['.primary', '.fallback'];

const clearBody = (): void => {
  document.body.replaceChildren();
};

const addSpan = (className: string, text: string): void => {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  document.body.appendChild(span);
};

// 要素内部に子要素や <br> 改行を持つ字幕を作る（Prime の複数行・装飾字幕を模す）。
const addSpanNodes = (className: string, ...children: (string | Node)[]): void => {
  const span = document.createElement('span');
  span.className = className;
  span.append(...children);
  document.body.appendChild(span);
};

const wordSpan = (text: string): HTMLSpanElement => {
  const span = document.createElement('span');
  span.textContent = text;
  return span;
};

describe('pickCaptionText', () => {
  beforeEach(clearBody);

  it('returns null when no caption element is present', () => {
    expect(pickCaptionText(document, SEL)).toBeNull();
  });

  it('returns trimmed text from the primary selector', () => {
    addSpan('primary', '  Hello there  ');
    expect(pickCaptionText(document, SEL)).toBe('Hello there');
  });

  it('joins multiple caption lines with a single space', () => {
    addSpan('primary', 'Line one');
    addSpan('primary', 'Line two');
    expect(pickCaptionText(document, SEL)).toBe('Line one Line two');
  });

  it('inserts a space at <br> line breaks within one caption element', () => {
    addSpanNodes('primary', 'First line', document.createElement('br'), 'Second line');
    expect(pickCaptionText(document, SEL)).toBe('First line Second line');
  });

  it('inserts a space between adjacent nested child elements', () => {
    addSpanNodes('primary', wordSpan('Hello'), wordSpan('world'));
    expect(pickCaptionText(document, SEL)).toBe('Hello world');
  });

  it('falls back to the next selector when the primary is absent', () => {
    addSpan('fallback', 'From fallback');
    expect(pickCaptionText(document, SEL)).toBe('From fallback');
  });

  it('returns null when the caption element is empty or whitespace', () => {
    addSpan('primary', '   ');
    expect(pickCaptionText(document, SEL)).toBeNull();
  });

  it('removes zero-width spaces so they do not widen gaps or stick to words', () => {
    addSpan('primary', '​ ​I\'m not gonna lie, ​ ​the driving​');
    expect(pickCaptionText(document, SEL)).toBe("I'm not gonna lie, the driving");
  });
});

// YouTube の装飾付き字幕（作成者がアップロードした影・縁取り付き字幕）は、同じ字幕を
// 影用と縁取り用の 2 枚の .caption-window としてぴったり重ねて描画する（実機で確認）。
describe('pickCaptionText with stacked caption layers', () => {
  beforeEach(clearBody);

  const LAYER = '.caption-window';
  const YT_SEL = ['.ytp-caption-segment'];
  const addWindow = (...lines: string[]): void => {
    const win = document.createElement('div');
    win.className = 'caption-window';
    for (const line of lines) {
      const seg = document.createElement('span');
      seg.className = 'ytp-caption-segment';
      seg.textContent = line;
      win.appendChild(seg);
    }
    document.body.appendChild(win);
  };

  it('reads a caption drawn as two identical stacked windows only once', () => {
    addWindow('​ ​I\'m not gonna lie, ​ ​', '​ ​the driving physics are insaaane.​ ​');
    addWindow('​ ​I\'m not gonna lie, ​ ​', '​ ​the driving physics are insaaane.​ ​');
    expect(pickCaptionText(document, YT_SEL, { layerSelector: LAYER }))
      .toBe("I'm not gonna lie, the driving physics are insaaane.");
  });

  it('keeps separate windows that show different lines', () => {
    addWindow('Top speaker');
    addWindow('Bottom speaker');
    expect(pickCaptionText(document, YT_SEL, { layerSelector: LAYER })).toBe('Top speaker Bottom speaker');
  });

  it('skips empty windows when comparing layers', () => {
    addWindow('​');
    addWindow('Hello');
    addWindow('Hello');
    expect(pickCaptionText(document, YT_SEL, { layerSelector: LAYER })).toBe('Hello');
  });
});

describe('pickCaptionLines — 字幕要素ごとに分けて読む', () => {
  it('Prime の字幕要素が 2 つあれば 2 つの文として返し、つなげた文は pickCaptionText と同じ', () => {
    const root = document.createElement('div');
    root.innerHTML = '<span class="atvwebplayersdk-captions-text">PREVIOUSLY ON "LOST"...</span>'
      + '<span class="atvwebplayersdk-captions-text">HEY, LOCKE. YOU HAVE A MESSAGE.<br>IT\'S GOING ON THE RAFT.</span>';
    expect(pickCaptionLines(root)).toEqual(['PREVIOUSLY ON "LOST"...', 'HEY, LOCKE. YOU HAVE A MESSAGE. IT\'S GOING ON THE RAFT.']);
    expect(pickCaptionText(root)).toBe('PREVIOUSLY ON "LOST"... HEY, LOCKE. YOU HAVE A MESSAGE. IT\'S GOING ON THE RAFT.');
  });

  it('字幕が無い・空なら空配列（pickCaptionText は null）', () => {
    const root = document.createElement('div');
    root.innerHTML = '<span class="atvwebplayersdk-captions-text"> </span>';
    expect(pickCaptionLines(root)).toEqual([]);
    expect(pickCaptionText(root)).toBeNull();
  });
});
