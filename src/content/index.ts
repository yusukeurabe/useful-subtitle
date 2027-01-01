import { isNetflix, isNetflixAd, isYouTube, isYouTubeAd } from './site';
import { getSettings, saveSettingsQuietly } from '../shared/settings';
import { tokenizeLine } from '../shared/tokenize';
import { toTrueCase } from '../shared/truecase';
import { startCaptionObserver } from './captionObserver';
import { createOverlay, type Overlay } from './overlay';
import { createTranscriptPanel, type TranscriptError, type TranscriptLoginResult, type TranscriptPanel } from './transcriptPanel';
import { createTranscriptRecorder, createRollingTranscriptRecorder } from './transcriptRecorder';
import { runLookup } from './interaction';
import { playPronunciation } from './audio';
import { fetchBaseWord, fetchWordInfo } from './word';
import { findVideo, forwardVideo, pauseElement, pauseVideo, resumeVideo, rewindVideo, seekVideo, togglePlayVideo } from './videoControl';
import type { AskResult } from './askBox';
import { createHoverPause } from './hoverPause';
import { BEFORE_COUNT, createCaptionTimeline } from './captionContext';
import { createLineStartTracker } from './lineStart';
import { extractContentId, createTitleSwitchDetector } from './contentIdentity';
import { cancelRequest, sendRequest } from '../shared/messages';
import { answerPresence, type PageUse } from '../shared/presence';
import { parseExplanation, parseSentenceMeaning } from '../shared/explanation';
import type { AskLineRequest, ErrorResponse } from '../shared/types';

/** 本編とみなす動画の最低尺（秒）。広告・プレビューはこれより短い（作品切替の判定と同じ値）。 */
const MAIN_VIDEO_MIN_SECONDS = 300;
/** 同時に出た字幕を別の行に分けたとき、1 回の更新で個別に訳す行数と 1 行の長さの上限。 */
const MAX_SEPARATE_TRANSLATIONS = 2;
const MAX_SEPARATE_TRANSLATION_CHARS = 300;

/** いまの使い方。字幕の画面ができるまでは何も使っていない。 */
let pageUse = (): PageUse => null;

async function main(): Promise<void> {
  const settings = await getSettings();
  const youtube = isYouTube();
  // 動画 ID が URL で分かり、ページを読み込み直さずに動画が切り替わるサイト（YouTube・Netflix）。
  const netflix = isNetflix();
  const idSite = youtube || netflix;
  let generation = 0;
  const notifyContextChanged = (): void => {
    try {
      void chrome.runtime.sendMessage({ type: 'contextChanged' }).catch(() => {});
    } catch { /* 拡張の再読み込み後は次の通常要求で再読み込みを案内する。 */ }
  };
  let historyGeneration = 0;
  let lineVersion = 0;
  let translationTimer: ReturnType<typeof setTimeout> | undefined;
  let translationQueuedAt = 0;
  const cancelTranslation = (): void => {
    clearTimeout(translationTimer);
    translationTimer = undefined;
  };

  // 字幕ホバーで一時停止（設定 OFF なら null で、通知は何もしない）。
  const hoverPause = settings.pauseOnSubtitleHover
    ? createHoverPause({ findVideo, pause: pauseElement, resume: resumeVideo })
    : null;
  // 画面に出た字幕を時刻順に覚え、解説のときに前後の字幕を添える（字幕をまたぐ文・フレーズ対策）。
  const timeline = createCaptionTimeline();
  // いま画面に出ている字幕が出た時刻（前後の字幕を引くキー）。
  let currentLineTime = 0;
  // 字幕の頭から再生する▶の戻り先。書き足し・描き直しで字幕が通知し直されても、
  // 字幕が最初に出た時刻を保つ（通知の瞬間を使うと字幕の途中へ戻ってしまう）。
  const lineStart = createLineStartTracker();
  // 巻き戻し・シークバー・字幕リストのクリックなどで本編がシークされたら知らせる。
  // 字幕の途中に着地すると字幕は途中から出るので、覚えている頭の時刻を使わせるため。
  // メディアイベントはバブリングしないため document のキャプチャ段で受ける。
  document.addEventListener('seeking', (e) => {
    const video = findVideo();
    if (video && e.target === video) lineStart.seeked(video.currentTime);
  }, true);
  // 解説のエラー。Claude サブスク接続の AUTH なら「ブラウザでログイン」ボタンを出す
  // （単語クリックのポップアップと同じ条件。API キーの AUTH はキーの誤りなので出さない）。
  const loginableError = (res: ErrorResponse): TranscriptError =>
    res.code === 'AUTH' && settings.provider === 'claude-subscription'
      ? { ok: false, error: res.error, login: true }
      : { ok: false, error: res.error };
  const login = async (): Promise<TranscriptLoginResult> => {
    const res = await sendRequest({ type: 'login' });
    if (res.ok) return { ok: true };
    // ログインの失敗（AUTH）と取り消し（CANCELED）だけ押し直せる。拡張の再読み込みなどは押しても直らない。
    return { ok: false, error: res.error, retry: res.code === 'AUTH' || res.code === 'CANCELED' };
  };
  const askLine = async (req: Omit<AskLineRequest, 'type'>): Promise<AskResult> => {
    const res = await sendRequest({ type: 'askLine', ...req });
    return res.ok ? { ok: true, text: res.text } : loginableError(res);
  };
  // 質問を書いている間は止める。字幕ホバーの一時停止が使えるなら同じ仕組みで止め、閉じたら再開する。
  const pauseForAsk = (): void => (hoverPause ? hoverPause.start() : pauseVideo());
  let overlay!: Overlay;
  overlay = createOverlay(
    {
      onLookup: (selection, sentence, anchor) =>
        void runLookup(overlay, settings, selection, sentence, anchor, timeline.neighbors(sentence, currentLineTime)),
      onPlayAudio: (selection, audioUrl) => void playPronunciation(selection, audioUrl),
      onSeek: seekVideo,
      onRewind: rewindVideo,
      onForward: forwardVideo,
      onTogglePlay: togglePlayVideo,
      // 字幕リストが有効なときだけ、字幕下に開閉ボタンを出す。
      onToggleTranscript: settings.showTranscriptPanel ? () => panel?.toggleOpen() : undefined,
      onAsk: ({ sentence, ...q }) => askLine({ ...q, text: sentence, ...timeline.neighbors(sentence, currentLineTime) }),
      onAskStart: pauseForAsk,
      onLogin: login,
      onHoverStart: () => hoverPause?.start(),
      onHoverEnd: (opts) => hoverPause?.end(opts),
    },
    {
      bottomPercent: settings.subtitleBottomPercent,
      onBottomChange: (percent) => void saveSettingsQuietly({ subtitleBottomPercent: percent }),
      // 単語ポップアップを右側の字幕リストの裏に隠さないよう、開いているリストを避けて置く。
      getAvoidRect: () => panel?.occupiedRect() ?? null,
    },
  );

  // 字幕下の再生/一時停止ボタンの見た目を本編 video の状態に合わせる。
  // Prime 自身の操作・Space キー・字幕ホバー停止など、どこで切り替わっても追従させる。
  // メディアイベントはバブリングしないため document のキャプチャ段で受ける。
  const syncPlayToggle = (): void => {
    const video = findVideo();
    if (video) overlay.setPlaying(!video.paused);
  };
  for (const ev of ['play', 'playing', 'pause', 'ended', 'loadstart'] as const) {
    document.addEventListener(ev, syncPlayToggle, true);
  }

  // 履歴への重複記録を防ぐ記録ポリシー。履歴クリックや再生バーで過去へ巻き戻して
  // 記録済み範囲を再生し直す間は記録せず、記録済み地点を追い越したら記録を再開する。
  // 消去ボタンより先に宣言しておく（onClearHistory から参照するため）。
  const recorder = createTranscriptRecorder();
  const rollingRecorder = createRollingTranscriptRecorder();

  // 履歴パネル。消去ボタン（onClearHistory）は履歴の全消去＋記録位置の初期化を束ねる。
  // 押下後に再生された字幕からまた記録が始まる。panel 自身を参照するので let で先に宣言する。
  let panel: TranscriptPanel | null = null;
  // いま画面に出ている字幕（Prime・Netflix の字幕要素ごと）。出続けている字幕を、隣に次の字幕が
  // 出たときにもう一度記録しないため、新しく出た字幕だけを履歴へ回す。
  let shownLines: readonly string[] = [];
  const clearHistory = (): void => {
    historyGeneration++;
    shownLines = [];
    panel?.clear();
    recorder.reset();
    rollingRecorder.reset();
  };
  panel = settings.showTranscriptPanel
    ? createTranscriptPanel({
        onSeek: seekVideo,
        onWordClick: settings.autoPauseOnClick ? pauseVideo : undefined,
        onExplainWord: async (word, sentence, neighbors) => {
          const res = await sendRequest({
            type: 'explainSelection',
            selection: word,
            context: sentence,
            ...neighbors,
          });
          if (!res.ok) return loginableError(res);
          const { senses, explanation, verbBase } = parseExplanation(res.text);
          return verbBase ? { ok: true, senses, explanation, verbBase } : { ok: true, senses, explanation };
        },
        onExplain: async (sentence, neighbors, signal) => {
          const requestId = crypto.randomUUID();
          signal.addEventListener('abort', () => cancelRequest(requestId), { once: true });
          const res = await sendRequest({ type: 'explainSentence', text: sentence, requestId, ...neighbors });
          if (!res.ok) return loginableError(res);
          const { translation, explanation } = parseSentenceMeaning(res.text, sentence);
          return { ok: true, translation, explanation };
        },
        onAsk: ({ sentence, neighbors, ...q }) => askLine({ ...q, text: sentence, ...neighbors }),
        onAskStart: pauseForAsk,
        onLogin: login,
        onLookupWordInfo: fetchWordInfo,
        onLookupBaseWord: fetchBaseWord,
        onPlayAudio: (word, audioUrl) => void playPronunciation(word, audioUrl),
        onClearHistory: clearHistory,
        // 履歴パネルに乗せている間も、字幕ホバーと同じ設定・仕組みで一時停止する。
        onHoverStart: () => hoverPause?.start(),
        onHoverEnd: (opts) => hoverPause?.end(opts),
        // 開閉のたびに、字幕下の開閉ボタンの点灯を合わせる。
        onOpenChange: (open) => overlay.setTranscriptOpen(open),
        // リストの単語ポップアップを、動画上の字幕と操作ボタンに重ねない。
        getAvoidRect: () => overlay.occupiedRect(),
      })
    : null;
  panel?.setVisible(!idSite);
  // 字幕リストの単語ポップアップは、動画が再生されるまで残す。どの操作で再生しても閉じる。
  // 止め直した後に遅れて届いた play（まだ停止中）では閉じない。
  document.addEventListener('play', (e) => {
    const video = findVideo();
    if (video && e.target === video && !video.paused) panel?.closeWordPopup();
  }, true);
  pageUse = () => {
    const uses = [overlay.pageUse(), panel?.pageUse() ?? null];
    return (['asking', 'asked', 'reading'] as const).find((use) => uses.includes(use)) ?? null;
  };
  let entryId = 0;
  // Prime は作品コード＋本編の尺、YouTube・Netflix は動画 ID のみで切り替えを判定する。
  const titleSwitch = createTitleSwitchDetector({ useDuration: !idSite });

  const resetForNewTitle = (): void => {
    generation++;
    notifyContextChanged();
    timeline.clear();
    lineStart.clear();
    clearHistory();
    cancelTranslation();
    overlay.clearLine();
  };
  // 作品が本当に切り替わったときだけ履歴を全消去し、記録位置も初期化する。
  const maybeResetForNewTitle = (): void => {
    const switched = titleSwitch.check({
      id: extractContentId(location.href),
      durationRaw: findVideo()?.duration ?? NaN,
    });
    if (switched) resetForNewTitle();
  };

  // 本編の動画が最後に読み込みを始めた時点の履歴 ID（それより後の行は、いま見ている話のもの）。
  // 本編の video がまだ分からなければ null。
  let loadMarkerId: number | null = null;
  let mainVideo: HTMLVideoElement | null = null;
  const markMainVideoLoad = (e: Event): void => {
    const video = e.target;
    if (!(video instanceof HTMLVideoElement)) return;
    if ((e.type === 'emptied' || e.type === 'loadstart') && video === mainVideo) {
      loadMarkerId = entryId; // 同じ video で次の話を読み込み始めた
    } else if (e.type === 'durationchange' && video !== mainVideo
      && Number.isFinite(video.duration) && video.duration >= MAIN_VIDEO_MIN_SECONDS) {
      mainVideo = video; // 本編の video が（新しく）分かった。広告・プレビューは尺が短いので除く
      loadMarkerId = entryId;
    }
  };

  // プレイヤーの「番組名＋話」が変わった＝別の話。尺がまったく同じ話どうしでも見分けられる。
  // ラベルはコントロールが出ている間しか読めず、気づくのが遅れることがあるので、
  // 本編がいまの話を読み込み始めた後に記録した行（新しい話の行）は残し、それより前だけ消す。
  const onTitleLabel = (label: string): void => {
    if (!titleSwitch.checkLabel(label)) return;
    const marker = loadMarkerId;
    if (marker === null) {
      resetForNewTitle();
      return;
    }
    timeline.clear();
    panel?.clear((entry) => entry.id > marker);
  };

  if (panel && !idSite) {
    // 動画の読み込み（エピソード切替など）を検知。フロンティアは従来どおり常に初期化し
    // （新しい動画を時刻 0 付近から記録できるように）、加えて作品が本当に変わったかを
    // 判定して履歴を全消去する。メディアイベントはバブリングしないため document の
    // キャプチャ段で受ける。
    const handleMediaLoad = (e: Event): void => {
      markMainVideoLoad(e);
      // 区間だけ忘れる。履歴に残っている行は覚えたままにし、同じ字幕を二重に足さない。
      recorder.restartCoverage();
      maybeResetForNewTitle();
    };
    for (const ev of ['loadstart', 'emptied', 'durationchange'] as const) {
      document.addEventListener(ev, handleMediaLoad, true);
    }
  }

  if (panel) {
    // 再生位置の変化を監視して履歴のアクティブ行を更新する。メディアイベントは
    // バブリングしないため document のキャプチャ段で受ける（広告での video 差し替えにも耐える）。
    const syncActiveRow = (): void => {
      const video = findVideo();
      if (video) panel.updateActiveByTime(video.currentTime);
    };
    for (const ev of ['timeupdate', 'seeked'] as const) {
      document.addEventListener(ev, syncActiveRow, true);
    }
    // シークで視聴済み区間を区切る。先へ飛ばした区間を「見た」と扱わないため、
    // 後で戻って見たときに記録される（Prime・YouTube 共通）。広告・プレビュー等の
    // 別 video のシークで本編の区間を細切れにしないよう、本編 video のシークだけを見る。
    document.addEventListener('seeking', (e) => {
      if (e.target !== findVideo()) return;
      recorder.breakRange();
      rollingRecorder.breakSequence();
    }, true);
  }

  // 広告復帰直後に同じ字幕を履歴へ二重記録しないため、直近の字幕を保持する。
  let currentText = '';
  let beforeAdText = '';
  let wasAd = false;
  let previousId = '';
  let wasActive = true;

  startCaptionObserver((raw, context, rawLines, chunkStart) => {
    overlay.syncMount();
    panel?.setVisible(context.active && !context.isAd);
    // ページ離脱・広告開始でも進行中の翻訳を無効化する。履歴は動画 ID 変更時だけ消す。
    if (idSite && ((wasActive && !context.active) || (!wasAd && context.isAd))) {
      generation++;
      notifyContextChanged();
      rollingRecorder.breakSequence();
      recorder.breakRange();
    }
    if (context.contentId !== previousId) {
      beforeAdText = '';
      // 別の動画の字幕を前後の字幕として混ぜない。
      timeline.clear();
      lineStart.clear();
    }
    else if (context.isAd && !wasAd) {
      beforeAdText = currentText;
      // 広告明けの字幕に、広告前の字幕の頭を引き継がない。
      lineStart.reset();
    }
    wasAd = context.isAd;
    wasActive = context.active;
    previousId = context.contentId;
    const version = ++lineVersion;
    // 記録の前に作品切替を判定する。切り替わっていれば履歴を空にしてから進むので、
    // 新作品の最初の字幕が履歴の先頭行になる。
    maybeResetForNewTitle();
    if (raw === null) {
      shownLines = [];
      lineStart.hide(findVideo()?.currentTime ?? NaN);
      cancelTranslation();
      currentText = '';
      overlay.clearLine(context.captionsOff);
      return;
    }
    const text = settings.truecaseSubtitle ? toTrueCase(raw) : raw;
    const resumedText = beforeAdText;
    beforeAdText = '';
    currentText = text;
    // 字幕が現れた瞬間の動画位置を一度だけ読む（履歴記録・前後の字幕のキー）。
    const videoTime = findVideo()?.currentTime ?? 0;
    currentLineTime = videoTime;
    timeline.add(text, videoTime);
    // ▶の戻り先は、この字幕の続きなら最初に出た時刻を引き継いだ「字幕の頭」。
    const start = lineStart.show(text, videoTime);
    overlay.renderLine(text, tokenizeLine(text), chunkStart ?? start);
    syncPlayToggle();

    // 巻き戻して記録済み範囲を再生し直している間は履歴へ重複記録しない。
    // 画面上の字幕・翻訳（overlay）は再視聴中も従来どおり表示する。
    // Prime は字幕要素ごとに別の行にする。2 つの字幕が同時に出ても 1 行につなげず、
    // 出続けている字幕の隣に次の字幕が出たときは、新しい字幕だけを記録する。
    const lines = rawLines ?? [raw];
    const previousLines = shownLines;
    shownLines = lines;
    // Netflix は1枚の字幕を画面の行ごとに別の要素で描くので、同時に出た行は1行にまとめ、
    // 動画上の字幕とリストの行（再生中の印・クリック・和訳の単位）を揃える。
    const newLines = lines.filter((line) => !previousLines.includes(line));
    const freshLines = (netflix && newLines.length > 1 ? [newLines.join(' ')] : newLines)
      .map((line) => (settings.truecaseSubtitle ? toTrueCase(line) : line));
    const entries = !panel || text === resumedText ? []
      : youtube ? [rollingRecorder.record(text, videoTime)].filter((e) => e !== null)
        // かたまりの途中へ飛んで来ても、行のクリックはかたまりの頭へ戻す。
        .map((entry) => ({ ...entry, videoTime: Math.min(chunkStart ?? Infinity, entry.videoTime) }))
        : recorder.recordLines(videoTime, freshLines).map((english) => ({ id: ++entryId, english, videoTime }));
    // 画面の字幕と同じ文の行は、画面用の訳をそのまま使う。別の行（同時に出た字幕）は個別に訳す。
    const recordedId = entries.find((e) => e.english === text)?.id ?? null;
    const separateEntries = entries.filter((e) => e.id !== recordedId);
    for (const entry of entries) panel?.append(entry);
    // 追加した行を即座にアクティブにする（timeupdate を待たずに反映）。
    if (entries.length > 0) panel?.updateActiveByTime(videoTime);

    if (!settings.dualSubtitle) {
      overlay.setTranslation({ kind: 'none' });
      return;
    }
    overlay.setTranslation({ kind: 'loading' });
    const requestGeneration = generation;
    const requestHistoryGeneration = historyGeneration;
    const contentId = context.contentId;
    const validSession = (): boolean => requestGeneration === generation && (
      !idSite || (!(youtube ? isYouTubeAd() : isNetflixAd()) && contentId === extractContentId(location.href))
    );
    // 同時に出る台詞はふつう 2 つまで。ページに字幕要素が大量にあっても訳のリクエストを
    // 増やしすぎないよう、個別に訳すのは 1 回の更新につき数行の短い文までにする。
    const shownTexts = lines.map((line) => (settings.truecaseSubtitle ? toTrueCase(line) : line));
    for (const entry of separateEntries.slice(0, MAX_SEPARATE_TRANSLATIONS)) {
      if (entry.english.length > MAX_SEPARATE_TRANSLATION_CHARS) continue;
      // 同時に出ている字幕のうち先に並ぶものは、この行の直前の台詞として渡す。
      const at = shownTexts.indexOf(entry.english);
      const { before = [], after } = timeline.neighbors(text, videoTime);
      const previous = [...before, ...shownTexts.slice(0, Math.max(0, at))].filter((t) => t !== entry.english).slice(-BEFORE_COUNT);
      void sendRequest({
        type: 'translateLine', text: entry.english,
        ...(previous.length ? { before: previous } : {}), ...(after ? { after } : {}),
      }).then((res) => {
        if (res.ok && validSession() && requestHistoryGeneration === historyGeneration) {
          panel?.setTranslation(entry.id, res.text, entry.english);
        }
      });
    }
    // 和訳は文脈で変わるので、前後の字幕も渡して訳させる。
    const translate = (): void => {
      translationTimer = undefined;
      if (!validSession() || version !== lineVersion) return;
      void sendRequest({ type: 'translateLine', text, ...timeline.neighbors(text, videoTime) }).then((res) => {
        if (!validSession()) return;
        if (res.ok && recordedId !== null && requestHistoryGeneration === historyGeneration) {
          panel?.setTranslation(recordedId, res.text, text);
        }
        if (version !== lineVersion) return;
        overlay.setTranslation(res.ok
          ? { kind: 'text', text: res.text }
          : res.code === 'RATE_LIMIT'
            ? { kind: 'text', text: res.error }
            : { kind: 'none' });
      });
    };
    if (youtube) {
      // ローリング字幕は即時表示し、翻訳だけ350msまとめる。連続更新でも1.5秒で送る。
      if (translationTimer === undefined) translationQueuedAt = Date.now();
      clearTimeout(translationTimer);
      translationTimer = setTimeout(translate, Math.max(0, Math.min(350, 1500 - (Date.now() - translationQueuedAt))));
    } else {
      translate();
    }
  }, panel && !idSite ? onTitleLabel : undefined);

  console.info('[Useful Subtitle] active on', location.hostname);
}

answerPresence(() => pageUse());
void main();
