import { findNewBuild } from '../shared/diskVersion';
import { hasOpenPages } from '../shared/presence';

const ALARM = 'self-update';
const ATTEMPT_KEY = 'selfUpdateAttempt';

export interface SelfUpdateDeps {
  findNewBuild: () => Promise<string | null>;
  hasOpenPages: () => Promise<boolean>;
  /** 新しいビルドが切り替え待ちであることをアイコンに出す／消す。 */
  showPending: (version: string | null) => Promise<void>;
  /** 前に自動で切り替えようとしたバージョン。 */
  getAttempt: () => Promise<string | undefined>;
  setAttempt: (version: string) => Promise<void>;
  reload: () => void;
}

/**
 * 新しいビルドがあれば読み込み直す。動画ページか設定画面が開いている間は印だけ出して待つ。
 * 同じバージョンへの自動切り替えは1回だけにする（切り替わらないときに繰り返さないため）。
 */
export async function checkSelfUpdate(deps: SelfUpdateDeps): Promise<void> {
  const version = await deps.findNewBuild();
  if (version === null) return deps.showPending(null);
  if ((await deps.getAttempt()) === version || (await deps.hasOpenPages())) return deps.showPending(version);
  await deps.setAttempt(version);
  deps.reload();
}

/** 1分ごとに新しいビルドを確かめる。フォルダから読み込んだ拡張機能だけで使う（ストア版は Chrome が更新する）。 */
export function startSelfUpdate(): void {
  const deps: SelfUpdateDeps = {
    findNewBuild,
    hasOpenPages,
    showPending: async (version) => {
      await chrome.action.setBadgeText({ text: version ? 'NEW' : '' });
      await chrome.action.setTitle({
        title: version ? '更新あり: 動画ページを閉じると自動で切り替わります' : 'Useful Subtitle 設定を開く',
      });
    },
    getAttempt: async () => (await chrome.storage.local.get(ATTEMPT_KEY))[ATTEMPT_KEY] as string | undefined,
    setAttempt: (version) => chrome.storage.local.set({ [ATTEMPT_KEY]: version }),
    reload: () => chrome.runtime.reload(),
  };
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) void checkSelfUpdate(deps).catch(() => {});
  });
  // background は何度も起動し直される。作り直すと待ち時間が最初に戻るので、無いときだけ作る。
  void chrome.alarms.get(ALARM).then((alarm) => {
    if (!alarm) return chrome.alarms.create(ALARM, { periodInMinutes: 1 });
    return undefined;
  }).catch(() => {});
}
