/**
 * 字幕を履歴パネルへ「新規に」記録すべきかを判定する記録ポリシー。
 *
 * 履歴行クリックや再生バーの手動操作で過去へ巻き戻すと、同じ字幕が DOM に
 * 再出現して重複が積み上がる。これを防ぐため「実際に続けて再生した区間
 * （視聴済み区間）」の一覧を保持し、どの視聴済み区間にも入らない字幕だけを
 * 新規として記録する。
 *
 * 以前は「記録済みの最大再生位置（フロンティア）」1つだけで判定していたが、
 * それだと先へ飛ばした後に飛ばした区間へ戻ると、まだ一度も見ていない字幕まで
 * 「フロンティアより前＝視聴済み」とみなされて記録されず、画面の字幕と履歴が
 * 連動しなくなっていた。シーク（{@link TranscriptRecorder.breakRange}）で区間を
 * 区切ることで、飛ばした区間は未視聴のまま残り、戻って見れば記録される。
 *
 * エピソード切替などで再生位置が小さい値に戻る場合は {@link reset} を呼ぶ。
 */
export interface TranscriptRecorder {
  /**
   * videoTime（秒）の字幕を履歴へ新規記録すべきかを返す。
   * 記録する場合（true）は視聴済み区間を広げる副作用を持つ。
   */
  shouldRecord(videoTime: number, english?: string): boolean;
  /**
   * 同じ瞬間に新しく出た複数の字幕（Prime の字幕要素ごと）のうち、履歴へ新規記録すべきものを返す。
   * 1 つでも記録すれば視聴済み区間を広げる。{@link shouldRecord} は同じ時刻の 2 つ目を
   * 視聴済みとして捨てるので、同時に出た字幕はこちらでまとめて判定する。
   */
  recordLines(videoTime: number, lines: readonly string[]): string[];
  /** シークを受けて、いまの視聴済み区間を閉じる（次の字幕から新しい区間）。 */
  breakRange(): void;
  /**
   * 視聴済み区間だけを忘れる（新しい動画の読み込み時に呼ぶ）。履歴パネルに残っている
   * 行は覚えたままにし、同じ字幕を二重に記録しない。
   */
  restartCoverage(): void;
  /** 視聴済み区間も記録済みの字幕もすべて忘れる（履歴の消去・作品切替時に呼ぶ）。 */
  reset(): void;
}

interface Range { start: number; end: number }

/**
 * 視聴済み区間の集合。`add` で再生位置を足すと、続けて再生している区間（open）を
 * 後ろへ伸ばす。`breakRange`（シーク）で open を閉じ、次の `add` から新しい区間になる。
 * シークイベントを取りこぼしても、open の始点より前へ戻った位置は新しい区間として扱う。
 */
function createPlaybackCoverage() {
  const closed: Range[] = [];
  let open: Range | null = null;
  // 続けて再生した区間ごとの通し番号。新しい区間を始めるたびに増える。
  let run = 0;
  const inside = (r: Range, t: number): boolean => r.start <= t && t <= r.end;
  const close = (): void => {
    if (open) closed.push(open);
    open = null;
  };
  return {
    /** 閉じた（過去の）視聴済み区間に入っているか。 */
    coversClosed: (t: number): boolean => closed.some((r) => inside(r, t)),
    /** 閉じた区間・いま伸ばしている区間のどちらかに入っているか。 */
    covers: (t: number): boolean => (open !== null && inside(open, t)) || closed.some((r) => inside(r, t)),
    add(t: number): void {
      if (open && t >= open.end) open.end = t;
      else {
        close();
        open = { start: t, end: t };
        run++;
      }
    },
    /** いま伸ばしている区間の通し番号（区間が閉じていれば null）。 */
    currentRun: (): number | null => (open ? run : null),
    /** 時刻 t を add したときに入る区間の通し番号。新しい区間になるなら null（既存のどの区間とも別）。 */
    runFor: (t: number): number | null => (open && t >= open.end ? run : null),
    breakRange: close,
    reset(): void {
      closed.length = 0;
      open = null;
    },
  };
}

/** 大小文字・句読点・空白の違いを無視して字幕の文面を比べるための正規化。 */
const normalizeCaption = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * 同じ字幕を「同じ場面のもの」とみなす再生位置の幅（秒）。字幕1枚の表示時間（長くて
 * 7秒ほど）より少し広く取り、字幕の途中へ着地した巻き戻し（出た時刻が頭からずれる）も拾う。
 */
const SAME_SCENE_SECONDS = 8;

/**
 * 履歴へ記録した字幕の文面と時刻の控え。視聴済み区間（時刻）の判定をすり抜けた重複
 * （巻き戻し直後の区間の境目、字幕の途中への着地、動画の読み込みで区間を忘れた後の再視聴など）を、
 * 文面で止める。続けて再生している区間の中で同じ台詞がもう一度出た場合（「No.」「No.」など）は
 * 別の発話なので止めない。
 */
function createRecordedCaptions() {
  const lines = new Map<number, { text: string; videoTime: number; run: number }>();
  return {
    set(id: number, english: string, videoTime: number, run: number): void {
      lines.set(id, { text: normalizeCaption(english), videoTime, run });
    },
    /**
     * 別の区間で記録済みの近い時刻の行に、この字幕がもう含まれているか。
     * `partial` のときは途中表示（記録済みの文の頭の部分）も含まれているとみなす。
     */
    has(english: string, videoTime: number, run: number | null, partial = false): boolean {
      const text = normalizeCaption(english);
      if (!text) return false;
      for (const line of lines.values()) {
        if (line.run === run || Math.abs(line.videoTime - videoTime) > SAME_SCENE_SECONDS) continue;
        if (line.text === text || (partial && line.text.startsWith(`${text} `))) return true;
      }
      return false;
    },
    clear(): void {
      lines.clear();
    },
  };
}

export function createTranscriptRecorder(): TranscriptRecorder {
  const coverage = createPlaybackCoverage();
  const recorded = createRecordedCaptions();
  let sequence = 0;

  const recordLines = (videoTime: number, lines: readonly (string | undefined)[]): (string | undefined)[] => {
    if (lines.length === 0 || coverage.covers(videoTime)) return [];
    const run = coverage.runFor(videoTime);
    const fresh = lines.filter((english) => english === undefined || !recorded.has(english, videoTime, run));
    if (fresh.length === 0) return [];
    coverage.add(videoTime);
    for (const english of fresh) {
      if (english !== undefined) recorded.set(++sequence, english, videoTime, coverage.currentRun() ?? -1);
    }
    return fresh;
  };

  return {
    shouldRecord: (videoTime: number, english?: string): boolean => recordLines(videoTime, [english]).length > 0,
    recordLines: (videoTime: number, lines: readonly string[]): string[] => recordLines(videoTime, lines) as string[],
    breakRange: coverage.breakRange,
    restartCoverage: coverage.reset,
    reset(): void {
      coverage.reset();
      recorded.clear();
    },
  };
}

/** YouTube の語単位の追記を同じ履歴 ID にまとめる。Prime の記録規則とは分離する。 */
export function createRollingTranscriptRecorder() {
  let sequence = 0;
  const coverage = createPlaybackCoverage();
  const recorded = createRecordedCaptions();
  let current: { id: number; english: string; videoTime: number; lastTime: number } | undefined;
  const normalize = normalizeCaption;
  return {
    record(english: string, videoTime: number) {
      if (!Number.isFinite(videoTime)) return null;
      // 記録中の行の続き（同じか後ろの時刻）は、過去の視聴済み区間に入らない限り続けて扱う。
      // それ以外（巻き戻し・視聴済み区間の再生）は記録しない。
      const continuing = current !== undefined && videoTime >= current.lastTime;
      if (continuing ? coverage.coversClosed(videoTime) : coverage.covers(videoTime)) {
        current = undefined;
        return null;
      }
      // 区間の境目などで時刻の判定をすり抜けても、別の区間で記録済みの行（途中表示を含む）なら記録しない。
      if (recorded.has(english, videoTime, coverage.runFor(videoTime), true)) {
        current = undefined;
        return null;
      }
      coverage.add(videoTime);
      const previous = current && normalize(current.english);
      const next = normalize(english);
      // 連続する字幕の追記だけを統合。間が空いた同じ台詞や遠いシーク先は別の行にする。
      if (current && videoTime - current.lastTime <= 3 && videoTime - current.videoTime <= 20
        && previous && next && (next === previous || next.startsWith(`${previous} `) || previous.startsWith(`${next} `))) {
        current.lastTime = videoTime;
        // DOM の入れ替え途中で短くなった字幕で、完成済みの文を削らない。
        if (previous.startsWith(`${next} `)) return null;
        current = { ...current, english };
      } else {
        current = { id: ++sequence, english, videoTime, lastTime: videoTime };
      }
      const { id, videoTime: start } = current;
      recorded.set(id, current.english, start, coverage.currentRun() ?? -1);
      return { id, english: current.english, videoTime: start };
    },
    /** シーク・広告などで連続が途切れた。行の統合を止め、視聴済み区間も閉じる。 */
    breakSequence() {
      current = undefined;
      coverage.breakRange();
    },
    reset() {
      current = undefined;
      coverage.reset();
      recorded.clear();
    },
  };
}
