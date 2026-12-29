import { findNewBuild } from '../shared/diskVersion';
import { answerHoldQueries, markTabs } from '../shared/holdPlayback';
import { PAGE_IDLE, findOpenPages, reloadStoppedTabs, type OpenPages } from '../shared/presence';

const ALARM = 'self-update';
/** 確認の間隔（分）。Chrome が許す最短の30秒。 */
const PERIOD_MINUTES = 0.5;
const ATTEMPT_KEY = 'selfUpdateAttempt';
const TABS_KEY = 'selfUpdateTabs';
/** 切り替え後に再読み込みするタブの記録が有効な時間。古い記録で別のタブを触らないため。 */
const TABS_VALID_MS = 60_000;

export interface SelfUpdateDeps {
  findNewBuild: () => Promise<string | null>;
  findOpenPages: () => Promise<OpenPages>;
  /** 新しいビルドが切り替え待ちであることをアイコンに出す／消す。 */
  showPending: (version: string | null) => Promise<void>;
  /** 前に自動で切り替えようとしたバージョン。 */
  getAttempt: () => Promise<string | undefined>;
  setAttempt: (version: string) => Promise<void>;
  /** 切り替え後に再読み込みするタブを覚える。 */
  rememberTabs: (ids: number[]) => Promise<void>;
  reload: () => void;
}

/**
 * 新しいビルドがあれば読み込み直す。動画の再生中など、使用中のページがある間は印だけ出して待つ。
 * 再生も操作もしていない動画ページは、切り替えた後に再読み込みして字幕機能を戻す。
 * 同じバージョンへの自動切り替えは1回だけにする（切り替わらないときに繰り返さないため）。
 */
export async function checkSelfUpdate(deps: SelfUpdateDeps): Promise<void> {
  const version = await deps.findNewBuild();
  if (version === null) return deps.showPending(null);
  if ((await deps.getAttempt()) === version) return deps.showPending(version);
  const pages = await deps.findOpenPages();
  if (pages.busy) return deps.showPending(version);
  await deps.setAttempt(version);
  await deps.rememberTabs(pages.idleTabs);
  deps.reload();
}

/** 切り替えの直前に覚えたタブを再読み込みする。background の起動時に呼ぶ。 */
async function restoreTabs(): Promise<void> {
  const saved = (await chrome.storage.local.get(TABS_KEY))[TABS_KEY] as { ids: number[]; at: number } | undefined;
  if (!saved) return;
  await chrome.storage.local.remove(TABS_KEY);
  if (Date.now() - saved.at < TABS_VALID_MS) await reloadStoppedTabs(saved.ids);
}

/** 30秒ごとと、動画ページが使われなくなったとき、タブを閉じたときに、新しいビルドを確かめる。フォルダから読み込んだ拡張機能だけで使う（ストア版は Chrome が更新する）。 */
export function startSelfUpdate(): void {
  const deps: SelfUpdateDeps = {
    findNewBuild,
    findOpenPages,
    showPending: async (version) => {
      await chrome.action.setBadgeText({ text: version ? 'NEW' : '' });
      await chrome.action.setTitle({
        title: version ? '更新あり: 動画を止めて少し待つと自動で切り替わります' : 'Useful Subtitle 設定を開く',
      });
    },
    getAttempt: async () => (await chrome.storage.local.get(ATTEMPT_KEY))[ATTEMPT_KEY] as string | undefined,
    setAttempt: (version) => chrome.storage.local.set({ [ATTEMPT_KEY]: version }),
    rememberTabs: async (ids) => {
      await markTabs(ids);
      await chrome.storage.local.set({ [TABS_KEY]: { ids, at: Date.now() } });
    },
    reload: () => chrome.runtime.reload(),
  };
  // 確認が重なって二重に切り替えないよう、終わるまで次を始めない。
  let checking = false;
  const check = (): void => {
    if (checking) return;
    checking = true;
    void checkSelfUpdate(deps).catch(() => {}).finally(() => { checking = false; });
  };
  answerHoldQueries();
  void restoreTabs().catch(() => {});
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) check();
  });
  // 動画を止めた後、次の定期確認（最大30秒後）を待たずに切り替える。
  chrome.runtime.onMessage.addListener((message: unknown, sender) => {
    if (sender.id === chrome.runtime.id && (message as { type?: unknown } | null)?.type === PAGE_IDLE) check();
  });
  // 動画ページを閉じて切り替えられるようになったら、次の定期確認を待たない。
  chrome.tabs.onRemoved.addListener(check);
  // background は何度も起動し直される。作り直すと待ち時間が最初に戻るので、無いときと間隔が違うときだけ作る。
  void chrome.alarms.get(ALARM).then((alarm) => {
    if (alarm?.periodInMinutes !== PERIOD_MINUTES) return chrome.alarms.create(ALARM, { periodInMinutes: PERIOD_MINUTES });
    return undefined;
  }).catch(() => {});
}
