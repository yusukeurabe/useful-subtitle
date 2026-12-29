import { holdTab } from './holdPlayback';

/**
 * 開いている動画ページ・設定画面が、いま拡張機能を読み込み直してよい状態かを background に答える。
 * 読み込み直すと、開いている動画ページの字幕機能はページを再読み込みするまで止まり、設定画面は閉じる。
 */
const PRESENCE = 'presence';
/** 画面に出ているページは、再生も操作もない時間がこれだけ続いたら読み込み直してよい。確認の間隔（30秒）と合わせて1分以内に収める。 */
export const IDLE_MS = 20 * 1000;
/** 解説や質問の答えを読んでいるページは、動きがなくてもこれだけ待つ。 */
export const READING_MS = 3 * 60 * 1000;
/** 休止中（省メモリ機能など）のタブは返事をしないので、待つのを打ち切る。 */
const ANSWER_TIMEOUT_MS = 2000;

const isPlaying = (): boolean =>
  [...document.querySelectorAll('video')].some((v) => !v.paused && !v.ended);

/**
 * 読み込み直すと困る使い方をしているか。
 * asking=質問を書きかけ・答え待ち（消えると取り戻せない）、asked=質問の答えが残っている、
 * reading=解説などを画面で読んでいる、null=どれでもない。
 */
export type PageUse = 'asking' | 'asked' | 'reading' | null;

/** 読み込み直してよくなるまでの、再生も操作もない時間。 */
function requiredIdleMs(use: PageUse, hidden: boolean): number {
  if (use === 'asking') return Infinity;
  if (use === 'asked') return READING_MS;
  if (hidden) return 0;
  return use === 'reading' ? READING_MS : IDLE_MS;
}

export function answerPresence(getUse: () => PageUse): void {
  let lastActive = Date.now();
  const touch = (): void => { lastActive = Date.now(); };
  // 一時停止して解説を読んでいる間に切り替わらないよう、操作と再生・停止の時刻を覚える。
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'visibilitychange', 'play', 'pause', 'ended']) {
    document.addEventListener(type, touch, { capture: true, passive: true });
  }
  chrome.runtime.onMessage?.addListener((message: unknown, _sender, sendResponse) => {
    if ((message as { type?: unknown } | null)?.type !== PRESENCE) return;
    const idle = !isPlaying() && Date.now() - lastActive >= requiredIdleMs(getUse(), document.visibilityState === 'hidden');
    sendResponse({ type: PRESENCE, idle });
  });
}

export interface OpenPages {
  /** 再生中・使用中のページがあるか。 */
  busy: boolean;
  /** 読み込み直してよいページのタブ。 */
  idleTabs: number[];
}

type Answer = 'none' | 'busy' | 'idle';

async function ask(tabId: number): Promise<Answer> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      chrome.tabs.sendMessage(tabId, { type: PRESENCE }).then((res: unknown): Answer => {
        const answer = res as { type?: unknown; idle?: unknown } | undefined;
        if (answer?.type !== PRESENCE) return 'none';
        return answer.idle === true ? 'idle' : 'busy'; // idle を答えない古い版のページは使用中とみなす
      }),
      // 相手がいないタブはすぐ失敗する。返事だけが無いのは、休止中＝再生していないページ。
      new Promise<Answer>((resolve) => { timer = setTimeout(() => resolve('idle'), ANSWER_TIMEOUT_MS); }),
    ]);
  } catch {
    return 'none';
  } finally {
    clearTimeout(timer);
  }
}

export async function findOpenPages(): Promise<OpenPages> {
  const ids = (await chrome.tabs.query({})).flatMap((tab) => (tab.id === undefined ? [] : [tab.id]));
  const answers = await Promise.all(ids.map(ask));
  return { busy: answers.includes('busy'), idleTabs: ids.filter((_, i) => answers[i] === 'idle') };
}

/**
 * 読み込み直しで字幕機能が止まったタブを再読み込みする。新しい版がもう動いているタブは触らない。
 * 再生していなかったタブなので、サイトの自動再生で勝手に始まらないようにする。
 */
export async function reloadStoppedTabs(ids: number[]): Promise<void> {
  await Promise.all(ids.map(async (id) => {
    if ((await ask(id)) !== 'none') return;
    holdTab(id);
    await chrome.tabs.reload(id).catch(() => {}); // 設定画面など、もう閉じたタブ
  }));
}
