/**
 * 自動更新のための再読み込みで、止まっていた動画をサイトの自動再生に始めさせないための部品。
 * 切り替える直前に、再読み込みする予定のページへ目印を残させる。読み込みの始めに目印を見つけたら、
 * ページ側（world: MAIN）で再生の開始そのものを断るので、一瞬も再生されない。
 * 休止中などで目印を残せなかったタブは、background に自分が対象かを尋ね、始まった再生を止める。
 * 利用者が自分で開いた・再読み込みしたページは対象にならず、サイトの自動再生はそのまま働く。
 */
const HOLD_QUERY = 'holdPlayback';
const MARK_REQUEST = 'markHoldPlayback';
const MARK_KEY = 'usefulSubtitleHoldPlayback';
/** 目印が有効な時間。切り替わらずに残った目印で、後の再読み込みを止めないため。 */
export const MARK_VALID_MS = 60_000;
/** 休止中のタブは返事をしないので、待つのを打ち切る。 */
const MARK_TIMEOUT_MS = 1000;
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

/** 切り替える直前に、再読み込みする予定のタブへ目印を残させる。 */
export async function markTabs(ids: number[]): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.allSettled(ids.map((id) => chrome.tabs.sendMessage(id, { type: MARK_REQUEST }))),
    new Promise((resolve) => { timer = setTimeout(resolve, MARK_TIMEOUT_MS); }),
  ]);
  clearTimeout(timer);
}

/** background に頼まれたら、このタブに目印を残す。sessionStorage は同じタブの再読み込みにだけ引き継がれる。 */
export function answerMarkRequests(): void {
  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if ((message as { type?: unknown } | null)?.type !== MARK_REQUEST) return;
    try {
      sessionStorage.setItem(MARK_KEY, String(Date.now()));
    } catch { /* 保存できないページは、読み込み後の問い合わせで止める。 */ }
    sendResponse({ ok: true });
  });
}

function isMarked(): boolean {
  try {
    const at = sessionStorage.getItem(MARK_KEY);
    return at !== null && Date.now() - Number(at) < MARK_VALID_MS;
  } catch {
    return false;
  }
}

function clearMark(): void {
  try {
    sessionStorage.removeItem(MARK_KEY);
  } catch { /* 保存できないページには目印も無い。 */ }
}

/** 利用者の操作があるまでの見張り。 */
function watchUser(): { signal: AbortSignal; release: () => void } {
  const stop = new AbortController();
  const release = (): void => stop.abort();
  const options = { capture: true, passive: true, signal: stop.signal };
  window.addEventListener('pointerdown', (e) => { if (e.isTrusted) release(); }, options);
  window.addEventListener('keydown', (e) => {
    // タブやアプリを切り替えるキーは、動画への操作とみなさない。
    if (!e.isTrusted || e.metaKey || e.ctrlKey || e.altKey || e.key === 'Shift') return;
    release();
  }, options);
  return { signal: stop.signal, release };
}

/** 見張りが続く間、始まった再生を止める。戻り値は、再生を止めた・断ったときに見張りの期限を延ばす関数。 */
function pauseStarted({ signal, release }: ReturnType<typeof watchUser>): () => void {
  let settle: ReturnType<typeof setTimeout> | undefined;
  const extend = (): void => {
    clearTimeout(settle);
    // 裏のタブは、表に出たときにサイトが再生を始めることがあるので、見えてから数える。
    if (!document.hidden) settle = setTimeout(release, SETTLE_MS);
  };
  let stopped = false;
  const onStopped = (): void => { stopped = true; extend(); };
  const pause = (v: HTMLVideoElement): void => {
    if (v.paused) return;
    v.pause();
    onStopped();
  };
  const options = { capture: true, passive: true, signal };
  document.addEventListener('visibilitychange', () => { if (stopped) extend(); }, options);
  // メディアイベントはバブリングしないため、キャプチャ段で受ける。
  for (const type of ['play', 'playing', 'timeupdate']) {
    document.addEventListener(type, (e) => {
      if (e.target instanceof HTMLVideoElement) pause(e.target);
    }, options);
  }
  document.querySelectorAll('video').forEach(pause); // 見張る前に始まったもの
  return onStopped;
}

/**
 * 目印のあるページで、利用者が操作するまで動画の再生を始めさせない。
 * ページ自身の play() を差し替えるため、world: MAIN で、サイトの処理より先に呼ぶ。
 */
export function blockPlaybackIfMarked(): void {
  if (!isMarked()) return;
  const user = watchUser();
  const onStopped = pauseStarted(user);

  const proto = HTMLMediaElement.prototype;
  const original = proto.play;
  const blocked = function play(this: HTMLMediaElement): Promise<void> {
    if (user.signal.aborted || !(this instanceof HTMLVideoElement)) return original.call(this);
    onStopped();
    // ブラウザが自動再生を断るときと同じ返し方にし、サイトに停止中の表示をさせる。
    return Promise.reject(new DOMException('play() was blocked after an extension update.', 'NotAllowedError'));
  };
  proto.play = blocked;

  // ページに付ける前の video はイベントが document に届かず、autoplay で音だけ先に鳴る。設定そのものを断る。
  const autoplay = Object.getOwnPropertyDescriptor(proto, 'autoplay')!;
  const setAutoplay = function (this: HTMLMediaElement, value: boolean): void {
    if (value && !user.signal.aborted && this instanceof HTMLVideoElement) onStopped();
    else autoplay.set!.call(this, value);
  };
  Object.defineProperty(proto, 'autoplay', { ...autoplay, set: setAutoplay });

  user.signal.addEventListener('abort', () => {
    if (proto.play === blocked) proto.play = original;
    if (Object.getOwnPropertyDescriptor(proto, 'autoplay')?.set === setAutoplay) Object.defineProperty(proto, 'autoplay', autoplay);
  });

  // HTML に書かれた autoplay 属性による再生は play() を通らない。データが揃って始まる前に外す。
  for (const type of ['loadstart', 'loadedmetadata', 'loadeddata']) {
    document.addEventListener(type, (e) => {
      if (e.target instanceof HTMLVideoElement && e.target.autoplay) {
        e.target.autoplay = false;
        onStopped();
      }
    }, { capture: true, signal: user.signal });
  }
}

/** 目印を残せなかったタブのための予備。自分のタブが対象なら、始まった再生を利用者が操作するまで止める。 */
export async function holdPlaybackAfterUpdate(): Promise<void> {
  const marked = isMarked();
  const user = watchUser(); // 返事を待つ間の操作も見落とさないよう、先に見張る。
  let answer: { hold?: unknown } | undefined;
  try {
    // 目印があっても尋ねる。background の記録を残すと、次に自分で再読み込みしたときに止めてしまう。
    answer = await chrome.runtime.sendMessage({ type: HOLD_QUERY });
  } catch { /* 答える相手がいなければ、何もしない。 */ }
  clearMark(); // 1回の再読み込みにだけ効かせる。ページ側は読み込みの始めにもう読んでいる。
  if (marked || answer?.hold !== true) return user.release();
  if (!user.signal.aborted) pauseStarted(user);
}
