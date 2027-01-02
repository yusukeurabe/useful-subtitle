import { AiError } from './aiClient';
import type { ErrorCode } from '../shared/types';

export interface NativeParams {
  model: string;
  system: string;
  user: string;
  maxTokens?: number;
}
export interface NativeContext {
  kind: 'translation' | 'interactive' | 'login';
  tabId?: number;
  /** 設定画面の明示的な接続テストだけ利用制限の再確認を許可する。 */
  retry?: boolean;
  /** 途中でやめるとき。同じ要求を待っている人がほかにいれば、その要求は続ける。 */
  signal?: AbortSignal;
}
interface Job {
  id: string;
  key: string;
  params: NativeParams;
  context: NativeContext;
  promise: Promise<string>;
  resolve: (text: string) => void;
  reject: (error: AiError) => void;
  /** この要求を待っている人の数（同じ要求はまとめる）。全員がやめたら取り消す。 */
  waiters: number;
  /** login() の重複呼び出しで同一の Promise を返すために保持する。 */
  done?: Promise<void>;
}
const MESSAGES: Partial<Record<ErrorCode, string>> = {
  AUTH: 'Claude Code で利用する Claude Pro アカウントにログインし直してください。',
  RATE_LIMIT: 'Claude の利用上限に達しました。自動送信を60秒停止します。時間をおいて接続テストしてください。',
  NATIVE_SETUP: '接続プログラムを登録し、拡張機能を再読み込みしてください。設定画面の手順を確認してください。',
  NETWORK: 'Claude Code との接続が切れました。ネットワークとログイン状態を確認してください。',
  TIMEOUT: 'Claude Code の応答がタイムアウトしました。時間をおいて再度お試しください。',
  BUSY: 'Claude が別の要求を処理中です。しばらく待って再度お試しください。',
  CANCELED: '設定・ページ・字幕の変更により処理を取り消しました。',
  UNKNOWN: 'Claude Code の応答を確認できませんでした。モデルの利用可否と接続設定を確認してください。',
};
/** 接続プログラムが UNKNOWN に添える理由。理由を送らない以前の接続プログラムでは、上の文言のまま出す。 */
const REASONS: Record<string, string> = {
  REFUSAL: 'Claude がこの内容への回答を断りました。もう一度お試しください。',
  TRUNCATED: 'Claude の回答が長すぎて途中で切れました。もう一度お試しください。',
  EMPTY: 'Claude の回答が空でした。もう一度お試しください。',
  TOO_LONG: 'Claude の回答が長すぎて表示できませんでした。もう一度お試しください。',
  SERVER: 'Claude のサーバーが混雑しているか、障害が起きています。少し待ってからお試しください。',
  MODEL: '選択したモデルを利用できません。設定画面のモデル名と、契約で使えるモデルか確認してください。',
  OTHER: 'Claude Code が原因不明のエラーを返しました。もう一度お試しください。',
};
const failure = (code: ErrorCode, reason?: unknown, status?: unknown): AiError => {
  const known = code === 'UNKNOWN' && typeof reason === 'string' && Object.hasOwn(REASONS, reason) ? REASONS[reason] : undefined;
  const suffix = known && Number.isInteger(status) ? `（エラー番号 ${String(status)}）` : '';
  return new AiError(code, known ? known + suffix : MESSAGES[code] ?? MESSAGES.UNKNOWN!);
};
/** 待っても自然には直らない失敗。続けて送らず、60秒はすべての要求を止める。 */
const BLOCKING: ReadonlySet<ErrorCode> = new Set<ErrorCode>(['RATE_LIMIT', 'AUTH', 'NATIVE_SETUP']);
/** それ以外の失敗がこの回数続いたら、字幕の自動翻訳だけを60秒止める（クリックした解説は止めない）。 */
const MAX_TRANSIENT_FAILURES = 3;
const LOGIN_FAILED = 'ログインできませんでした。もう一度お試しください。';
const LOGIN_TIMEOUT_MS = 250_000;
const REQUEST_TIMEOUT_MS = 55_000;
const isLogin = (job: Job | undefined): boolean => job?.context.kind === 'login';
/** ログインは取り消し以外の失敗をすべて「ログインできませんでした」に揃える。 */
const failureFor = (job: Job, code: ErrorCode): AiError =>
  isLogin(job) && code !== 'CANCELED' ? new AiError('AUTH', LOGIN_FAILED) : failure(code);

/** タブ単位で重複をまとめる。他タブのキャンセルが共有要求に影響しない。 */
export function createNativeClient(connect = () => chrome.runtime.connectNative('com.useful_subtitle.claude')) {
  let port: chrome.runtime.Port | undefined;
  let active: Job | undefined;
  let sequence = 0;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let handover: ReturnType<typeof setTimeout> | undefined;
  let reconnectAfter = 0;
  let cooldownUntil = 0;
  let cooldownError = failure('RATE_LIMIT');
  let transientFailures = 0;
  const coolDown = (error: AiError): void => {
    // 一時的な失敗1回で、無関係な単語まで60秒エラーにしない。
    if (!BLOCKING.has(error.code)) {
      if (++transientFailures < MAX_TRANSIENT_FAILURES) return;
      // すべてを止めている間は、翻訳だけの停止に弱めない。
      if (isPaused('interactive')) return;
    }
    cooldownUntil = Date.now() + 60_000;
    cooldownError = error;
  };
  const isPaused = (kind: NativeContext['kind']): boolean =>
    Date.now() < cooldownUntil && (BLOCKING.has(cooldownError.code) || kind === 'translation');
  const interactive: Job[] = [];
  const translations = new Map<number | undefined, Job>();

  const close = (): void => {
    clearTimeout(idle);
    clearTimeout(timeout);
    const old = port;
    if (old && active) reconnectAfter = Date.now() + 750;
    port = undefined;
    old?.disconnect();
  };
  /** keepLogin: 他の要求の失敗では、待機中のログイン（失敗を直すための依頼）を残す。 */
  const clearPending = (code: ErrorCode, keepLogin = false): void => {
    const kept = keepLogin ? interactive.filter(isLogin) : [];
    for (const job of [...interactive, ...translations.values()]) {
      if (!kept.includes(job)) job.reject(failureFor(job, code));
    }
    interactive.splice(0, interactive.length, ...kept);
    translations.clear();
  };
  const reset = (code: ErrorCode = 'CANCELED'): void => {
    clearTimeout(handover);
    handover = undefined;
    // ログイン中の切断などはログインの失敗として扱い、利用停止（60 秒）は掛けない。
    if (code !== 'CANCELED' && !isLogin(active)) coolDown(failure(code));
    close();
    if (active) active.reject(failureFor(active, code));
    active = undefined;
    clearPending(code);
  };
  /** ログインの時間切れ: 利用停止は掛けず、ポートを閉じて次の依頼へ進む。 */
  const expireLogin = (): void => {
    const job = active;
    close();
    active = undefined;
    job?.reject(new AiError('AUTH', LOGIN_FAILED));
    pump();
  };
  const pump = (): void => {
    if (active) return;
    if (Date.now() < reconnectAfter) {
      handover ??= setTimeout(() => { handover = undefined; pump(); }, reconnectAfter - Date.now());
      return;
    }
    const job = interactive.shift() ?? translations.values().next().value as Job | undefined;
    if (!job) {
      if (port) idle = setTimeout(close, 30_000);
      return;
    }
    if (job.context.kind === 'translation') translations.delete(job.context.tabId);
    active = job;
    clearTimeout(idle);
    try {
      if (!port) {
        const current = connect();
        port = current;
        current.onDisconnect.addListener(() => {
          // lastError must be consumed, but raw OS/CLI messages are not exposed.
          void chrome.runtime.lastError;
          if (port === current) reset('NATIVE_SETUP');
        });
        current.onMessage.addListener((reply: unknown) => {
          if (port !== current || !active) return;
          const value = reply as { id?: unknown; ok?: unknown; text?: unknown; code?: unknown; reason?: unknown; status?: unknown } | null;
          if (!value || typeof value !== 'object' || value.id !== active.id || typeof value.ok !== 'boolean'
            || (value.ok && (typeof value.text !== 'string' || !value.text.trim() || value.text.length > 100_000))
            || (!value.ok && (typeof value.code !== 'string' || !Object.hasOwn(MESSAGES, value.code)))) {
            if (isLogin(active)) expireLogin();
            else reset('UNKNOWN');
            return;
          }
          clearTimeout(timeout);
          const done = active;
          active = undefined;
          if (value.ok) {
            transientFailures = 0;
            if (!BLOCKING.has(cooldownError.code)) cooldownUntil = 0;
            if (done.context.retry || isLogin(done)) cooldownUntil = 0;
            done.resolve(value.text as string);
          }
          else if (isLogin(done)) done.reject(new AiError('AUTH', LOGIN_FAILED));
          else {
            const code = value.code as ErrorCode;
            const error = failure(code, value.reason, value.status);
            coolDown(error);
            // 一時的な失敗は、その要求だけの失敗にする。待機中の要求は続ける。
            if (BLOCKING.has(code)) clearPending(code, true);
            done.reject(error);
          }
          pump();
        });
      }
      const login = isLogin(job);
      timeout = setTimeout(() => (login ? expireLogin() : reset('TIMEOUT')), login ? LOGIN_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
      if (login) port.postMessage({ id: job.id, action: 'login' });
      else {
        // Enumerate fields: even an extra apiKey on a caller's object never crosses this boundary.
        const { model, system, user, maxTokens } = job.params;
        port.postMessage({ id: job.id, model, system, user, ...(maxTokens === undefined ? {} : { maxTokens }) });
      }
    } catch {
      reset('NATIVE_SETUP');
    }
  };
  /** 送信中の要求を取り消す。接続を閉じると、接続プログラムが Claude Code の処理を止める。 */
  const cancelActive = (): void => {
    active?.reject(failure('CANCELED'));
    close();
    active = undefined;
    pump();
  };
  /** 要求を待つ人に加える。signal で全員がやめたら、待機中でも送信中でも取り消す。 */
  const join = (job: Job, signal: AbortSignal | undefined): Promise<string> => {
    job.waiters++;
    signal?.addEventListener('abort', () => {
      if (--job.waiters > 0) return;
      const queued = interactive.indexOf(job);
      if (queued !== -1) interactive.splice(queued, 1);
      else if (translations.get(job.context.tabId) === job) translations.delete(job.context.tabId);
      else if (active === job) { cancelActive(); return; }
      job.reject(failure('CANCELED'));
    }, { once: true });
    return job.promise;
  };
  const request = (params: NativeParams, context: NativeContext): Promise<string> => {
    if (context.signal?.aborted) return Promise.reject(failure('CANCELED'));
    if (isPaused(context.kind) && !context.retry) return Promise.reject(cooldownError);
    const key = JSON.stringify([context.tabId, context.kind, params.model, params.system, params.user, params.maxTokens]);
    const same = [active, ...interactive, ...translations.values()].find(job => job?.key === key);
    if (same) {
      // A → B → A: active A can be shared, but queued B is no longer the latest caption.
      const pending = translations.get(context.tabId);
      if (context.kind === 'translation' && pending && pending !== same) {
        pending.reject(failure('CANCELED'));
        translations.delete(context.tabId);
      }
      return join(same, context.signal);
    }
    if (context.kind === 'interactive' && interactive.length >= 8) return Promise.reject(failure('BUSY'));
    if (context.kind === 'translation' && !translations.has(context.tabId) && translations.size >= 8) return Promise.reject(failure('BUSY'));
    let resolve!: Job['resolve'];
    let reject!: Job['reject'];
    const promise = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
    const job: Job = { id: String(++sequence), key, params, context, promise, resolve, reject, waiters: 0 };
    if (context.kind === 'interactive') interactive.push(job);
    else {
      translations.get(context.tabId)?.reject(failure('CANCELED'));
      translations.set(context.tabId, job);
    }
    void join(job, context.signal);
    pump();
    return promise;
  };
  const retireTranslation = (tabId: number): void => {
    translations.get(tabId)?.reject(failure('CANCELED'));
    translations.delete(tabId);
  };
  const dropTab = (tabId: number): void => {
    retireTranslation(tabId);
    for (let i = interactive.length - 1; i >= 0; i--) {
      if (interactive[i]!.context.tabId === tabId) interactive.splice(i, 1)[0]!.reject(failure('CANCELED'));
    }
    if (active?.context.tabId === tabId) cancelActive();
  };
  /** Claude へのログインを依頼する。待機中の作業より先に実行し、重複呼び出しは同じ Promise を返す。 */
  const login = (): Promise<void> => {
    const existing = [active, ...interactive].find(isLogin);
    if (existing?.done) return existing.done;
    let resolve!: Job['resolve'];
    let reject!: Job['reject'];
    const promise = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
    const done = promise.then(() => undefined);
    const job: Job = { id: String(++sequence), key: 'login', params: { model: '', system: '', user: '' }, context: { kind: 'login' }, promise, resolve, reject, waiters: 1, done };
    interactive.unshift(job);
    pump();
    return done;
  };
  return { request, reset, dropTab, retireTranslation, login };
}
