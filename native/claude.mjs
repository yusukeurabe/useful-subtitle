import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, delimiter } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { validateRequest } from './protocol.mjs';

const OUTPUT_LIMIT = 256 * 1024;
const TEXT_LIMIT = 64 * 1024;
const MESSAGES = {
  AUTH: 'Claude Code で Claude の契約アカウントにログインしてください。API キー認証では利用できません。',
  RATE_LIMIT: 'Claude の利用上限に達しました。時間をおいて再度お試しください。',
  NETWORK: 'Claude との通信が中断されたか、時間内に完了しませんでした。接続を確認してください。',
  NATIVE_SETUP: 'Claude 接続の設定を確認し、必要ならセットアップをやり直してください。管理ポリシーがある環境はこの接続に対応していません。',
  BUSY: 'Claude が別のリクエストを処理しています。少し待ってからお試しください。',
  UNKNOWN: 'Claude の応答を取得できませんでした。選択したモデルが契約で利用可能か確認してください。',
};
/** detail の reason（分類名）と status（HTTP の番号）だけを添える。CLI の生の文言は拡張に渡さない。 */
export function failure(id, code, detail = {}) {
  const { reason, status } = detail;
  return { id, ok: false, code, error: MESSAGES[code], ...(reason ? { reason } : {}), ...(status ? { status } : {}) };
}
export function isolatedEnv(source) {
  const allowed = ['HOME', 'USER', 'LOGNAME', 'PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'LC_MESSAGES'];
  return Object.fromEntries(allowed.filter(key => typeof source[key] === 'string').map(key => [key, source[key]]));
}
const isolation = ['--safe-mode', '--setting-sources', '', '--settings', '{"disableAllHooks":true}', '--tools', '', '--disallowedTools', 'mcp__*', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--disable-slash-commands', '--no-chrome'];
const managedFiles = ['/Library/Application Support/ClaudeCode/managed-settings.json', '/Library/Application Support/ClaudeCode/managed-settings.d', '/Library/Application Support/ClaudeCode/managed-mcp.json', '/Library/Managed Preferences/com.anthropic.claudecode.plist', '/etc/claude-code/managed-settings.json', '/etc/claude-code/managed-settings.d', '/etc/claude-code/managed-mcp.json'];

function execute(file, args, input, options, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) return reject({ code: 'NETWORK' });
    let child;
    try {
      options.beforeSpawn?.();
      const env = { ...isolatedEnv(options.env), CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(options.maxTokens), CLAUDE_CODE_MAX_RETRIES: '0' };
      env.PATH = [dirname(options.nodePath), env.PATH].filter(Boolean).join(delimiter);
      child = options.spawn(file, args, { cwd: options.cwd, env, shell: false, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    } catch { reject({ code: 'NATIVE_SETUP' }); return; }
    let stdout = '', stderr = '', bytes = 0, error, settled = false, killTimer;
    const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') };
    const kill = (signal) => {
      try {
        if (child.pid && process.platform !== 'win32') process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch { try { child.kill(signal); } catch {} }
    };
    const stop = (code) => {
      if (error) return;
      error = { code };
      kill('SIGTERM');
      killTimer = setTimeout(() => kill('SIGKILL'), 500);
    };
    const abort = () => stop('NETWORK');
    const timer = setTimeout(abort, timeoutMs);
    options.signal?.addEventListener('abort', abort, { once: true });
    const finish = (exitCode) => {
      if (settled) return; settled = true;
      stdout += decoders.stdout.end(); stderr += decoders.stderr.end();
      clearTimeout(timer); clearTimeout(killTimer);
      if (error && child.pid && process.platform !== 'win32') {
        try { process.kill(-child.pid, 'SIGKILL'); } catch {}
      }
      options.signal?.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve({ stdout, stderr, exitCode });
    };
    const collect = (kind, data) => {
      bytes += data.length;
      if (bytes > OUTPUT_LIMIT) { stop('UNKNOWN'); return; }
      if (kind === 'stdout') stdout += decoders.stdout.write(data); else stderr += decoders.stderr.write(data);
    };
    child.stdout.on('data', chunk => collect('stdout', chunk));
    child.stderr.on('data', chunk => collect('stderr', chunk));
    child.on('error', () => { error = { code: 'NATIVE_SETUP' }; finish(null); });
    child.on('close', finish);
    child.stdin.on('error', () => stop('NETWORK'));
    try { options.onSpawn?.(child.pid); } catch { stop('NATIVE_SETUP'); }
    child.stdin.end(input);
    if (options.signal?.aborted) abort();
  });
}
/**
 * エラーの文言から失敗の種類を決める。数字は「API Error: 429」のような番号だけを見る。
 * 以前は応答の JSON 全体から 401・429 を探していて、無関係な ID の数字で誤判定していた。
 */
function classify(text, knownStatus) {
  const status = Number.isInteger(knownStatus) ? knownStatus : Number(/\b(?:API Error|status(?: code)?|HTTP|Repeated)\D{0,3}([45]\d\d)\b/i.exec(text)?.[1]) || undefined;
  const detail = reason => ({ code: 'UNKNOWN', reason, status });
  // 混雑（529）は契約の利用上限とは別。時間をおけば直るので、上限として扱わない。
  if (status === 529 || /overloaded/i.test(text)) return detail('SERVER');
  if (status === 429 || /rate.?limit|usage.?limit|hit your .{0,20}limit|limit reached/i.test(text)) return { code: 'RATE_LIMIT' };
  if (status === 401 || /unauthorized|authentication|not logged in/i.test(text)) return { code: 'AUTH' };
  if (status >= 500 || /internal server error/i.test(text)) return detail('SERVER');
  if (/output token (?:maximum|limit)/i.test(text)) return detail('TRUNCATED');
  if (/usage policy|unable to respond to this request/i.test(text)) return detail('REFUSAL');
  if (/selected model|model.{0,80}(?:not exist|not found|not available|access)/i.test(text)) return detail('MODEL');
  if (isNetworkError(text)) return { code: 'NETWORK' };
  return detail('OTHER');
}
function isNetworkError(text) {
  return /network|connection|timed?.?out|ECONN|ENOTFOUND|EAI_AGAIN|\bDNS\b|(?:can't reach|cannot reach|unreachable).*API server|fetch failed/i.test(text);
}
/** 推論の応答が使えない理由。使えるなら null。答えの本文は分類に使わない（network の解説を通信エラーとしない）。 */
function resultProblem(result, { exitCode, stderr }) {
  if (result?.type !== 'result') return { code: 'UNKNOWN', reason: 'OTHER' };
  if (result.stop_reason === 'refusal') return { code: 'UNKNOWN', reason: 'REFUSAL' };
  if (result.stop_reason === 'max_tokens') return { code: 'UNKNOWN', reason: 'TRUNCATED' };
  if (exitCode !== 0 || result.subtype !== 'success' || result.is_error !== false) {
    const message = [result.result, ...(Array.isArray(result.errors) ? result.errors : [])].filter(text => typeof text === 'string' && text.trim()).join(' ');
    return classify(message || stderr, result.api_error_status);
  }
  if (typeof result.result !== 'string' || !result.result.trim()) return { code: 'UNKNOWN', reason: 'EMPTY' };
  if (Buffer.byteLength(result.result, 'utf8') > TEXT_LIMIT) return { code: 'UNKNOWN', reason: 'TOO_LONG' };
  return null;
}
export const LOGIN_TIMEOUT_MS = 225000; // ＋状態確認 15 秒 = 240 秒。拡張側 250 秒より先に終える。
/** ログイン後の auth status 確認の持ち時間。ログインの締め切りとは別に取る（締め切り間際の許可を失敗扱いにしない）。 */
const LOGIN_STATUS_TIMEOUT_MS = 15000;

/** 依頼の検証・設定の組み立て・管理ポリシー検査を行う。使えない環境なら null を返す。 */
function prepare(request, options, timeoutMs) {
  validateRequest(request);
  const config = { spawn: nodeSpawn, env: process.env, timeoutMs, nodePath: process.execPath, ...options, maxTokens: Math.max(1024, request.maxTokens ?? 1024) };
  const policyFiles = [...managedFiles];
  if (config.env.HOME) policyFiles.push(join(config.env.HOME, 'Library/Preferences/com.anthropic.claudecode.plist'), join(config.env.HOME, 'Library/Managed Preferences/com.anthropic.claudecode.plist'));
  if (config.env.USER && /^[a-zA-Z0-9._-]+$/.test(config.env.USER)) policyFiles.push(`/Library/Managed Preferences/${config.env.USER}/com.anthropic.claudecode.plist`);
  if (!isAbsolute(config.claudePath ?? '') || !isAbsolute(config.cwd ?? '') || !isAbsolute(config.nodePath ?? '') || policyFiles.some(file => (config.policyExists ?? existsSync)(file))) return null;
  const deadline = Date.now() + config.timeoutMs;
  // budgetMs を渡すと、全体の締め切りではなくその呼び出し専用の持ち時間で打ち切る。
  const invoke = (args, input, budgetMs) => execute(config.claudePath, args, input, config, budgetMs ?? Math.max(1, deadline - Date.now()));
  return { config, invoke };
}
/** 公式 CLI の auth status で、Claude サブスク（Pro/Max）でログイン済みかを確かめる。 */
async function isSubscribed(invoke, budgetMs) {
  const auth = await invoke([...isolation, 'auth', 'status', '--json'], '', budgetMs);
  let status;
  try { status = JSON.parse(auth.stdout); } catch { return false; }
  return auth.exitCode === 0 && status.loggedIn === true && status.authMethod === 'claude.ai' && status.apiProvider === 'firstParty'
    && (status.subscriptionType === undefined || ['pro', 'max'].includes(status.subscriptionType));
}
const requestId = request => typeof request?.id === 'string' && request.id.length <= 128 ? request.id : '';

export async function runClaude(request, options = {}) {
  const id = requestId(request);
  try {
    const prepared = prepare(request, options, options.timeoutMs ?? 45000);
    if (!prepared) return failure(id, 'NATIVE_SETUP');
    // ログインなど action 付きの依頼は推論に進めない。
    if (request.action !== undefined) return failure(id, 'UNKNOWN');
    const { invoke } = prepared;
    if (!(await isSubscribed(invoke))) return failure(id, 'AUTH');
    const response = await invoke(['-p', ...isolation, '--no-session-persistence', '--output-format', 'json', '--max-turns', '1', '--effort', 'low', '--model', request.model, '--system-prompt', request.system], request.user);
    let result;
    try { result = JSON.parse(response.stdout); } catch { const problem = classify(response.stderr); return failure(id, problem.code, problem); }
    const problem = resultProblem(result, response);
    if (problem) return failure(id, problem.code, problem);
    return { id, ok: true, text: result.result };
  } catch (error) { return failure(id, MESSAGES[error?.code] ? error.code : 'UNKNOWN'); }
}

/** 公式 CLI の Claude サブスクログインを起動する。ブラウザが開き、許可されると CLI が自ら終了する。 */
export async function runLogin(request, options = {}) {
  const id = requestId(request);
  try {
    if (request?.action !== 'login') return failure(id, 'UNKNOWN');
    const prepared = prepare(request, options, options.timeoutMs ?? LOGIN_TIMEOUT_MS);
    if (!prepared) return failure(id, 'NATIVE_SETUP');
    const { invoke } = prepared;
    const login = await invoke([...isolation, 'auth', 'login', '--claudeai'], '');
    if (login.exitCode !== 0) return failure(id, 'AUTH');
    if (!(await isSubscribed(invoke, LOGIN_STATUS_TIMEOUT_MS))) return failure(id, 'AUTH');
    return { id, ok: true, text: 'OK' };
  } catch (error) { return failure(id, MESSAGES[error?.code] ? error.code : 'UNKNOWN'); }
}
