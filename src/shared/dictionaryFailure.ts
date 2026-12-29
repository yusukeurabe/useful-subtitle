/**
 * Cambridge のページを読めなかったときの記録。設定画面で理由を確かめられるようにする。
 * このブラウザの中だけに置き、調べた単語は残さない。
 */
const KEY = 'cambridgeFailure';

export interface CambridgeFailure {
  at: number;
  reason: string;
}

export async function recordCambridgeFailure(reason: string): Promise<void> {
  await chrome.storage.local.set({ [KEY]: { at: Date.now(), reason } satisfies CambridgeFailure });
}

export async function lastCambridgeFailure(): Promise<CambridgeFailure | null> {
  const v = (await chrome.storage.local.get(KEY))[KEY] as Partial<CambridgeFailure> | undefined;
  return typeof v?.at === 'number' && typeof v.reason === 'string' ? { at: v.at, reason: v.reason } : null;
}
