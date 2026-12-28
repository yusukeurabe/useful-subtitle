/**
 * YouTube の自動字幕（話すたびに1語ずつ増える字幕）を、Netflix や Prime Video のような
 * 「かたまり」に区切る部品。DOM や通信には触れない。
 *
 * 画面の字幕にはまだ話していない語が無いので、画面を読むだけではかたまりを先に出せない。
 * そこで YouTube のプレイヤーが読み込んだ字幕データ（1語ごとの時刻つき）を先に区切っておき、
 * 画面にいま出ている語がどのかたまりに入るかを引く。
 */
export interface CaptionChunk {
  text: string;
  /** 先頭の語が出る時刻（秒）。 */
  start: number;
}

export interface ChunkedTrack {
  /**
   * 画面の字幕 shown（videoTime 秒に出ている）の最後の語が入っているかたまり。
   * 字幕データと画面が食い違う（別の字幕に切り替えたなど）なら null。
   */
  find(shown: string, videoTime: number): CaptionChunk | null;
}

interface Word {
  text: string;
  /** 前の語との間に空白があるか（日本語などでは無い）。 */
  spaced: boolean;
  time: number;
}

/** 1つのかたまりの上限。映像配信の字幕の目安（42文字×2行、7秒）に合わせる。 */
const MAX_CHARS = 84;
const MAX_SECONDS = 7;
/** これより短いかたまりは、短いほど避ける。 */
const COMFORTABLE_CHARS = 60;
/** 語の始まりどうしがこれだけ離れたら、話が途切れたとみなして必ず区切る（秒）。 */
const LONG_PAUSE = 1.8;
/** 区切ってよい程度の間（秒）。 */
const SHORT_PAUSE = 0.7;

/** 画面の字幕と字幕データを照らすのに使う、末尾の文字数（長いほうから試す）。 */
const TAIL_LENGTHS = [30, 12];
/** 画面に残っている字幕の最後の語は、いまの再生位置からこの範囲にあるはず（秒）。 */
const LOOK_BACK = 15;
const LOOK_AHEAD = 1.5;

const SENTENCE_END = /[.!?…。！？][)"'”’」』]*$|[\])]$/;
const ABBREVIATION = /^(?:mr|mrs|ms|dr|st|vs|prof|[a-z])\.$/i;
const CLAUSE_END = /[,;:、，][)"'”’」』]*$/;
const SPEAKER_CHANGE = /^(?:>>|-\s*\p{Lu})/u;
/** この語の前は区切りやすい。 */
const CLAUSE_START = /^(?:and|but|or|so|because|if|when|while|where|which|who|that|then|although|though|unless|until|since|as)$/i;
/** この語の後ろで区切ると、続きの語と離れて読みにくい。 */
const DANGLING = /^(?:a|an|the|my|your|his|her|its|our|their|this|these|those|of|to|in|on|at|for|with|from|by|into|about|and|but|or|so|because|if|when|that|which|who|i|you|he|she|it|we|they|i'm|you're|he's|she's|it's|we're|they're|is|are|was|were|am|be|been|do|does|did|have|has|had|can|could|will|would|should|not|don't|very|really)$/i;

const letters = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * YouTube の字幕データ（json3）から語と時刻を取り出す。
 * 語ごとの時刻を持たない字幕は、もともとかたまりで表示されるので null。
 */
function readWords(data: unknown): Word[] | null {
  const events = (data as { events?: unknown } | null)?.events;
  if (!Array.isArray(events)) return null;
  const words: Word[] = [];
  let timedWords = false;
  for (const event of events) {
    if (!Array.isArray(event?.segs) || !Number.isFinite(event.tStartMs)) continue;
    let spaced = true;
    for (const seg of event.segs) {
      if (typeof seg?.utf8 !== 'string') continue;
      const offset = Number.isFinite(seg.tOffsetMs) ? seg.tOffsetMs : 0;
      if (offset > 0) timedWords = true;
      for (const part of seg.utf8.split(/(\s+)/)) {
        if (!part) continue;
        if (/^\s+$/.test(part)) {
          spaced = true;
          continue;
        }
        words.push({ text: part, spaced, time: (event.tStartMs + offset) / 1000 });
        spaced = false;
      }
    }
  }
  return timedWords ? words : null;
}

const endsSentence = (word: Word): boolean => SENTENCE_END.test(word.text) && !ABBREVIATION.test(word.text);

/** word と next の間で区切ることの悪さ（0 が最良）。 */
function breakCost(word: Word, next: Word): number {
  if (endsSentence(word)) return 0;
  if (CLAUSE_END.test(word.text)) return 0.15;
  if (next.time - word.time >= SHORT_PAUSE) return 0.2;
  if (DANGLING.test(word.text)) return 1.3;
  return CLAUSE_START.test(next.text) ? 0.4 : 0.8;
}

/** 途切れなく話している語の並び [from, to) を、読みやすい区切りの組み合わせで分け、各かたまりの先頭を返す。 */
function splitRun(words: readonly Word[], from: number, to: number): number[] {
  // best[i]: 先頭から i 語目の手前までを分けたときの最小の悪さ。
  const best = [0];
  const cutAt = [0];
  for (let end = 1; end <= to - from; end++) {
    const last = words[from + end - 1]!;
    const edge = from + end < to ? breakCost(last, words[from + end]!) : 0;
    let chars = 0;
    let innerSentences = 0;
    best[end] = Infinity;
    for (let begin = end - 1; begin >= 0; begin--) {
      const word = words[from + begin]!;
      chars += word.text.length + (begin < end - 1 && words[from + begin + 1]!.spaced ? 1 : 0);
      if (begin < end - 1) {
        if (chars > MAX_CHARS || last.time - word.time > MAX_SECONDS) break;
        if (endsSentence(word)) innerSentences++;
      }
      const short = Math.max(0, COMFORTABLE_CHARS - chars) / COMFORTABLE_CHARS;
      const cost = best[begin]! + edge + short * short + innerSentences * 0.25;
      if (cost < best[end]!) {
        best[end] = cost;
        cutAt[end] = begin;
      }
    }
  }
  const starts: number[] = [];
  for (let end = to - from; end > 0; end = cutAt[end]!) starts.unshift(from + cutAt[end]!);
  return starts;
}

/** 字幕データをかたまりに区切る。1語ずつ増える字幕でなければ null。 */
export function chunkTrack(data: unknown): ChunkedTrack | null {
  const words = readWords(data);
  if (!words) return null;

  const starts: number[] = [];
  for (let from = 0, i = 1; i <= words.length; i++) {
    if (i < words.length && words[i]!.time - words[i - 1]!.time < LONG_PAUSE && !SPEAKER_CHANGE.test(words[i]!.text)) continue;
    for (const start of splitRun(words, from, i)) starts.push(start);
    from = i;
  }

  const chunkOf: CaptionChunk[] = [];
  starts.forEach((start, n) => {
    const members = words.slice(start, starts[n + 1] ?? words.length);
    const text = members.map((w, i) => (i > 0 && w.spaced ? ' ' : '') + w.text).join('');
    const chunk = { text, start: members[0]!.time };
    for (const _ of members) chunkOf.push(chunk);
  });

  // 記号と空白を除いた全文と、各文字がどの語のものか。
  let all = '';
  const wordAt: number[] = [];
  const offsets = words.map((word, i) => {
    const offset = all.length;
    const key = letters(word.text);
    all += key;
    for (let j = 0; j < key.length; j++) wordAt.push(i);
    return offset;
  });

  return {
    find(shown, videoTime) {
      const key = letters(shown);
      const first = words.findIndex((w) => w.time >= videoTime - LOOK_BACK);
      if (!key || first === -1) return null;
      for (const length of TAIL_LENGTHS) {
        const tail = key.slice(-length);
        // 同じ言い回しが近くに何度もあれば、いまの再生位置までに話した一番新しいものを選ぶ。
        let found: number | null = null;
        for (let at = all.indexOf(tail, Math.max(0, offsets[first]! - tail.length)); at !== -1; at = all.indexOf(tail, at + 1)) {
          const index = wordAt[at + tail.length - 1]!;
          const { time } = words[index]!;
          if (time > videoTime + LOOK_AHEAD) break;
          if (index < first || (found !== null && time > videoTime + 0.2)) continue;
          found = index;
        }
        if (found !== null) return chunkOf[found]!;
      }
      return null;
    },
  };
}
