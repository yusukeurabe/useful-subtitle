/**
 * 開いている画面（動画ページ・設定画面）が使用中であることを background に答える。
 * 拡張機能を読み込み直すと、開いている動画ページの字幕機能は止まり、設定画面は閉じる。
 * どちらかが開いている間は自動の読み込み直しを待つため、background がタブごとに尋ねる。
 */
const PRESENCE = 'presence';

export function answerPresence(): void {
  chrome.runtime.onMessage?.addListener((message: unknown, _sender, sendResponse) => {
    if ((message as { type?: unknown } | null)?.type === PRESENCE) sendResponse({ type: PRESENCE });
  });
}

/** 使用中と答えるタブが1つでもあるか。答える相手がいないタブは送信が失敗するので「いない」とみなす。 */
export async function hasOpenPages(): Promise<boolean> {
  const tabs = await chrome.tabs.query({});
  const answers = await Promise.all(tabs.map(async (tab) => {
    if (tab.id === undefined) return false;
    try {
      const res = (await chrome.tabs.sendMessage(tab.id, { type: PRESENCE })) as { type?: unknown } | undefined;
      return res?.type === PRESENCE;
    } catch {
      return false;
    }
  }));
  return answers.includes(true);
}
