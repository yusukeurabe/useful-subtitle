import { handleRequest, type HandlerDeps } from './handler';
import type { RequestMessage } from '../shared/types';

export function isVideoUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (
      // Netflix はページ内で移動しても最初の URL（ホームなど）が届くことがあるので、パスでは絞らない。
      ['www.youtube.com', 'youtube.com', 'www.primevideo.com', 'www.netflix.com'].includes(url.hostname)
      || (['www.amazon.co.jp', 'www.amazon.com'].includes(url.hostname) && url.pathname.startsWith('/gp/video/'))
    );
  } catch { return false; }
}
export function isRequest(value: unknown): value is RequestMessage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const text = (key: string, max = 8192): boolean => typeof v[key] === 'string' && (v[key] as string).length > 0 && (v[key] as string).length <= max;
  // 前後の字幕（任意）。あれば最大 8 件・各 8192 文字までの文字列配列に限る。
  const neighbors = (key: string): boolean => v[key] === undefined || (
    Array.isArray(v[key]) && (v[key] as unknown[]).length <= 8
      && (v[key] as unknown[]).every((s) => typeof s === 'string' && s.length > 0 && s.length <= 8192)
  );
  const withNeighbors = (): boolean => neighbors('before') && neighbors('after');
  const optional = (key: string, max: number): boolean => v[key] === undefined || text(key, max);
  // これまでの質問と答え（任意）。あれば最大 3 往復。
  const history = (): boolean => v.history === undefined || (
    Array.isArray(v.history) && v.history.length <= 3 && v.history.every((t: unknown) => {
      const turn = t as { question?: unknown; answer?: unknown } | null;
      return typeof turn?.question === 'string' && turn.question.length <= 500
        && typeof turn.answer === 'string' && turn.answer.length <= 1500;
    })
  );
  switch (v.type) {
    case 'ping': return true;
    case 'login': return true;
    case 'translateLine': return text('text') && withNeighbors();
    case 'explainSentence': return text('text') && optional('requestId', 64) && withNeighbors();
    case 'explainSelection': return text('selection', 2048) && text('context') && withNeighbors();
    case 'askLine': return text('question', 500) && text('text') && optional('selection', 2048)
      && optional('explanation', 2000) && history() && withNeighbors();
    case 'lookupWord': return text('text', 256);
    case 'playAudio': return text('url', 2048) && /^https:\/\/(?:dictionary\.cambridge\.org|(?:ssl\.)?gstatic\.com|api\.dictionaryapi\.dev)\//.test(v.url as string);
    default: return false;
  }
}

/** 非同期の設定・キャッシュ読み込みをまたぐ要求にも同じ世代を適用する。 */
export function createRequestBoundary(deps: HandlerDeps, native: { reset: () => void; dropTab: (tabId: number) => void; retireTranslation: (tabId: number) => void }) {
  let settingsRevision = 0;
  const tabs = new Map<number, { url: string; text?: string; translation: number }>();
  // 途中でやめられる要求（requestId 付き）。番号はタブの中でだけ通じる。
  const cancelable = new Map<string, AbortController>();
  const dropTab = (tabId: number): void => {
    tabs.delete(tabId);
    native.dropTab(tabId);
  };
  const settingsChanged = (): void => { settingsRevision++; native.reset(); };
  const dispatch = (message: unknown, sender: chrome.runtime.MessageSender) => {
    if (sender.id !== chrome.runtime.id) return undefined;
    const value = message as { type?: unknown } | null;
    const options = sender.url === chrome.runtime.getURL('options.html');
    const tabId = sender.tab?.id;
    const content = tabId !== undefined && sender.frameId === 0 && typeof sender.url === 'string' && isVideoUrl(sender.url);
    if (!options && !content) return undefined;
    if (options && value?.type !== 'ping') return undefined;
    if (content && value?.type === 'ping') return undefined;
    if (content && value?.type === 'contextChanged') {
      dropTab(tabId!);
      return Promise.resolve({ ok: true as const, text: '' });
    }
    if (content && value?.type === 'cancelRequest') {
      const { requestId } = value as { requestId?: unknown };
      if (typeof requestId === 'string') cancelable.get(`${tabId}:${requestId}`)?.abort();
      return Promise.resolve({ ok: true as const, text: '' });
    }
    if (!isRequest(message)) return undefined;
    let state: { url: string; text?: string; translation: number } | undefined;
    if (content) {
      state = tabs.get(tabId!);
      if (!state || state.url !== sender.url) {
        dropTab(tabId!);
        state = { url: sender.url!, translation: 0 };
        tabs.set(tabId!, state);
      }
      if (message.type === 'translateLine' && state.text !== message.text) {
        state.text = message.text;
        state.translation++;
        // Retire pending work before any async settings/cache read, including a newer cache hit.
        native.retireTranslation(tabId!);
      }
    }
    const revision = settingsRevision;
    const translation = state?.translation;
    const cancelKey = content && message.type === 'explainSentence' && message.requestId ? `${tabId}:${message.requestId}` : undefined;
    const controller = cancelKey ? new AbortController() : undefined;
    if (cancelKey) cancelable.set(cancelKey, controller!);
    const response = handleRequest(message, deps, {
      tabId: content ? tabId : undefined,
      isCurrent: () => settingsRevision === revision && (!content || tabs.get(tabId!) === state),
      canDispatchSubscription: () => message.type !== 'translateLine' || state?.translation === translation,
      signal: controller?.signal,
    });
    return cancelKey ? response.finally(() => cancelable.delete(cancelKey)) : response;
  };
  return { dispatch, dropTab, settingsChanged };
}
