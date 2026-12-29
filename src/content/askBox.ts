import type { AskTurn } from '../shared/types';
import type { PageUse } from '../shared/presence';
import { isUserClick } from './userClick';

/** 質問の結果。login=true は Claude サブスク接続の再ログインで直る失敗。 */
export type AskResult = { ok: true; text: string } | { ok: false; error: string; login?: boolean };

export interface AskBoxOptions {
  /** 質問を送る。history はこの欄でのこれまでの質問と答え（古い順）。 */
  ask: (question: string, history: AskTurn[]) => Promise<AskResult>;
  /** 「ブラウザでログイン」。成功したら同じ質問を送り直す。未指定ならボタンを出さない。 */
  onLogin?: () => Promise<{ ok: true } | { ok: false; error: string; retry: boolean }>;
  /** 入力欄を使い始めた（動画を止めるため）。 */
  onFocus?: () => void;
  onBlur?: () => void;
  /** 高さが変わりうる変化があった。turn は表示を合わせたい最新の質問（入力中の変化では null）。 */
  onLayout?: (turn: HTMLElement | null) => void;
}

export interface AskBox {
  el: HTMLDivElement;
  focus(): void;
  /** 書きかけ・やり取りがある、または入力中か（字幕の描き直しで消さないため）。 */
  inUse(): boolean;
  /** 自動更新の切り替えを待たせる必要があるか。 */
  use(): PageUse;
}

/** 受け取り側（requestBoundary）の上限と合わせる。接続プログラムに渡せる長さ（16384 字）に収めるため。 */
const MAX_QUESTION = 500;
const MAX_HISTORY = 3;
const MAX_HISTORY_ANSWER = 1500;

export const ASK_STYLES = `
.ask { display: contents; }
.ask-turn { margin-top: 10px; -webkit-user-select: text; user-select: text; cursor: auto; }
.ask-q { color: #8ab4ff; font-weight: 700; white-space: pre-wrap; overflow-wrap: anywhere; }
.ask-q::before { content: 'Q. '; }
.ask-a { margin-top: 2px; color: #f3f3f3; white-space: pre-wrap; overflow-wrap: anywhere; }
.ask-a.loading { opacity: 0.7; }
.ask-a.err { color: #ff8a8a; }
.ask-form { display: flex; align-items: flex-end; gap: 6px; margin-top: 10px; }
.ask-input {
  flex: 1 1 auto; min-width: 0; box-sizing: border-box; padding: 5px 9px; resize: none;
  field-sizing: content; min-height: 30px; max-height: 96px;
  border: 1px solid rgba(255, 255, 255, 0.22); border-radius: 8px; outline: none;
  background: rgba(255, 255, 255, 0.08); color: #f3f3f3; text-shadow: none;
  font: inherit; font-size: 13px; line-height: 18px; cursor: text;
}
.ask-input::placeholder { color: rgba(255, 255, 255, 0.5); }
.ask-input:focus { border-color: #8ab4ff; background: rgba(255, 255, 255, 0.12); }
.ask-send, .ask-login {
  flex: none; height: 30px; padding: 0 10px; border: 1px solid #8ab4ff; border-radius: 8px;
  background: transparent; color: #cfe0ff; font: inherit; font-size: 12px; line-height: 1; cursor: pointer;
}
.ask-login { display: block; margin-top: 6px; }
.ask-send:hover:not(:disabled), .ask-login:hover:not(:disabled) { background: rgba(138, 180, 255, 0.15); }
.ask-send:disabled, .ask-login:disabled { opacity: 0.5; cursor: default; }
.ask-send:focus-visible, .ask-login:focus-visible { outline: 2px solid #8ab4ff; outline-offset: 1px; }
`;

/** 字幕の文章について質問し、その場で答えを読む欄。続けて質問すると、前のやり取りを踏まえて答える。 */
export function createAskBox(opts: AskBoxOptions): AskBox {
  const el = document.createElement('div');
  el.className = 'ask';
  const turns = document.createElement('div');
  turns.className = 'ask-turns';
  const form = document.createElement('div');
  form.className = 'ask-form';
  const input = document.createElement('textarea');
  input.className = 'ask-input';
  input.rows = 1;
  input.maxLength = MAX_QUESTION;
  input.placeholder = 'Ask about this subtitle';
  input.setAttribute('aria-label', 'Ask about this subtitle');
  const send = document.createElement('button');
  send.type = 'button';
  send.className = 'ask-send';
  send.textContent = 'Send';
  form.append(input, send);
  el.append(turns, form);

  const history: AskTurn[] = [];
  let pending = false;
  let focused = false;
  const update = (): void => {
    send.disabled = pending || !input.value.trim();
  };

  const run = async (question: string, turn: HTMLElement, answer: HTMLElement): Promise<void> => {
    pending = true;
    update();
    answer.className = 'ask-a loading';
    answer.textContent = 'Thinking…';
    opts.onLayout?.(turn);
    const res = await opts.ask(question, history.slice(-MAX_HISTORY))
      .catch((): AskResult => ({ ok: false, error: '質問を送れませんでした。もう一度お試しください。' }));
    pending = false;
    if (res.ok) {
      history.push({ question, answer: res.text.slice(0, MAX_HISTORY_ANSWER) });
      answer.className = 'ask-a';
      answer.textContent = res.text;
    } else {
      showError(question, turn, answer, res.error, res.login === true);
    }
    update();
    opts.onLayout?.(turn);
  };

  function showError(question: string, turn: HTMLElement, answer: HTMLElement, error: string, canLogin: boolean): void {
    answer.className = 'ask-a err';
    answer.textContent = error;
    if (canLogin && opts.onLogin) {
      const login = opts.onLogin;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ask-login';
      btn.textContent = 'ブラウザでログイン';
      btn.addEventListener('click', (e) => {
        if (!isUserClick(e) || !btn.isConnected || pending) return;
        pending = true;
        update();
        btn.disabled = true;
        btn.textContent = 'ブラウザでログインを完了してください…';
        void login().then((r) => {
          pending = false;
          if (r.ok) {
            void run(question, turn, answer);
            return;
          }
          showError(question, turn, answer, r.error, r.retry);
          update();
          opts.onLayout?.(turn);
        });
      });
      answer.appendChild(btn);
    } else if (!input.value) {
      // 打ち直さずに送り直せるよう、質問を入力欄へ戻す。
      input.value = question;
    }
  }

  const submit = (): void => {
    const question = input.value.trim();
    if (!question || pending) return;
    input.value = '';
    // 失敗した質問は、次の質問を送るときに片付ける。
    for (const err of turns.querySelectorAll('.ask-a.err')) err.parentElement?.remove();
    const turn = document.createElement('div');
    turn.className = 'ask-turn';
    const q = document.createElement('div');
    q.className = 'ask-q';
    q.textContent = question;
    const answer = document.createElement('div');
    turn.append(q, answer);
    turns.appendChild(turn);
    void run(question, turn, answer);
  };

  // キーはページへ伝えない。伝わると、文字を打つたびにサイトのショートカット（スペースで再生など）が動く。
  for (const type of ['keydown', 'keyup', 'keypress'] as const) {
    el.addEventListener(type, (e) => e.stopPropagation());
  }
  // クリックも伝えない。プレイヤーが既定の動作を止めて入力欄にフォーカスできなくなったり、行の移動が動いたりするため。
  for (const type of ['mousedown', 'pointerdown', 'click', 'dblclick'] as const) {
    el.addEventListener(type, (e) => e.stopPropagation());
  }
  input.addEventListener('keydown', (e) => {
    // 日本語入力の変換を確定する Enter では送らない。
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (isUserClick(e)) submit();
    }
  });
  input.addEventListener('input', () => {
    update();
    opts.onLayout?.(null);
  });
  input.addEventListener('focus', () => {
    focused = true;
    opts.onFocus?.();
  });
  input.addEventListener('blur', () => {
    focused = false;
    opts.onBlur?.();
  });
  // 送信ボタンを押しても入力欄のフォーカスを保ち、続けて質問できるようにする。
  send.addEventListener('mousedown', (e) => e.preventDefault());
  send.addEventListener('click', (e) => {
    if (isUserClick(e)) submit();
  });
  update();

  return {
    el,
    focus: () => input.focus({ preventScroll: true }),
    inUse: () => focused || pending || turns.hasChildNodes() || input.value.trim() !== '',
    use: () => {
      if (pending || input.value.trim() !== '') return 'asking';
      if (turns.hasChildNodes()) return 'asked';
      return focused ? 'reading' : null;
    },
  };
}
