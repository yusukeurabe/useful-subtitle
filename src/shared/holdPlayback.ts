/**
 * 自動更新のための再読み込みで、止まっていた動画をサイトの自動再生に始めさせないための部品。
 * background が再読み込みするタブを覚えておき、ページ側が読み込みの始めに自分が対象かを尋ねる。
 * 利用者が自分で開いた・再読み込みしたページは対象にならず、サイトの自動再生はそのまま働く。
 */
const HOLD_QUERY = 'holdPlayback';
/**
 * 止めた後、サイトの再生のやり直しに備えて見張る時間。操作（クリック・キー）があればすぐやめる。
 * キーボードの再生キーなど、ページに届かない操作での再生を止め続けないよう、短く区切る。
 */
export const SETTLE_MS = 5000;

const heldTabs = new Set<number>();

/** これから再読み込みするタブを覚える。 */
export function holdTab(tabId: number): void {
  heldTabs.add(tabId);
}

/** ページからの問い合わせに答える。1回の再読み込みにだけ効かせるため、答えたら忘れる。 */
export function answerHoldQueries(): void {
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if ((message as { type?: unknown } | null)?.type !== HOLD_QUERY) return;
    const id = sender.tab?.id;
    sendResponse({ hold: id !== undefined && heldTabs.delete(id) });
  });
}

/** 自分のタブが対象なら、利用者が操作するまで動画の再生を止める。ページの読み込みの始めに呼ぶ。 */
export async function holdPlaybackAfterUpdate(): Promise<void> {
  // 返事を待つ間の操作も見落とさないよう、先に見張る。
  const stop = new AbortController();
  const release = (): void => stop.abort();
  const options = { capture: true, passive: true, signal: stop.signal };
  window.addEventListener('pointerdown', (e) => { if (e.isTrusted) release(); }, options);
  window.addEventListener('keydown', (e) => {
    // タブやアプリを切り替えるキーは、動画への操作とみなさない。
    if (!e.isTrusted || e.metaKey || e.ctrlKey || e.altKey || e.key === 'Shift') return;
    release();
  }, options);

  let answer: { hold?: unknown } | undefined;
  try {
    answer = await chrome.runtime.sendMessage({ type: HOLD_QUERY });
  } catch { /* 答える相手がいなければ、何もしない。 */ }
  if (answer?.hold !== true) return release();
  if (stop.signal.aborted) return;

  let settle: ReturnType<typeof setTimeout> | undefined;
  const pause = (v: HTMLVideoElement): void => {
    if (v.paused) return;
    v.pause();
    clearTimeout(settle);
    settle = setTimeout(release, SETTLE_MS);
  };
  // メディアイベントはバブリングしないため、キャプチャ段で受ける。
  for (const type of ['play', 'playing', 'timeupdate']) {
    document.addEventListener(type, (e) => {
      if (e.target instanceof HTMLVideoElement) pause(e.target);
    }, options);
  }
  document.querySelectorAll('video').forEach(pause); // 返事を待つ間に始まったもの
}
