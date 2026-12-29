import { getSettings, saveSettings } from '../shared/settings';
import { sendRequest } from '../shared/messages';
import { findNewBuild } from '../shared/diskVersion';
import { answerPresence } from '../shared/presence';
import { lastCambridgeFailure } from '../shared/dictionaryFailure';
import type { AiProvider, ExplanationLanguage } from '../shared/types';

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} が見つかりません`);
  return node as T;
}

const API_USAGE = {
  title: 'その他の API を使用する機能（従量課金）',
  note: '一度翻訳・解説した内容は保存されるため、同じ内容の再表示では API を使用しません。',
  states: {
    used: 'API を使用する',
    whenOn: 'ON で API を使用する',
    onHover: 'カーソルを合わせると API を使用する',
  },
};
const SUBSCRIPTION_USAGE = {
  title: 'その他のサブスク枠を使う機能',
  note: '一度翻訳・解説した内容は保存されるため、同じ内容の再表示では枠を使いません。',
  states: {
    used: 'サブスク枠を使う',
    whenOn: 'ON でサブスク枠を使う',
    onHover: 'カーソルを合わせるとサブスク枠を使う',
  },
};

function renderUsage(provider: string): void {
  const usage = provider === 'claude-subscription' ? SUBSCRIPTION_USAGE : API_USAGE;
  el<HTMLElement>('usageTitle').textContent = usage.title;
  el<HTMLElement>('usageNote').textContent = usage.note;
  document.querySelectorAll<HTMLElement>('[data-usage]').forEach((row) => {
    const state = row.querySelector('.usage-state');
    if (state) state.textContent = usage.states[row.dataset.usage as keyof typeof usage.states];
  });
}

export async function init(): Promise<void> {
  const dataConsent = el<HTMLInputElement>('dataConsent');
  const provider = el<HTMLSelectElement>('provider');
  const apiArea = el<HTMLElement>('apiArea');
  const subscriptionArea = el<HTMLElement>('subscriptionArea');
  const apiKey = el<HTMLInputElement>('apiKey');
  const model = el<HTMLInputElement>('model');
  const lang = el<HTMLSelectElement>('lang');
  const dualSubtitle = el<HTMLInputElement>('dualSubtitle');
  const autoPause = el<HTMLInputElement>('autoPause');
  const pauseOnHover = el<HTMLInputElement>('pauseOnHover');
  const truecaseSubtitle = el<HTMLInputElement>('truecaseSubtitle');
  const showTranscriptPanel = el<HTMLInputElement>('showTranscriptPanel');
  const testBtn = el<HTMLButtonElement>('test');
  const status = el<HTMLSpanElement>('status');

  const s = await getSettings();
  provider.value = s.provider;
  const showProvider = (): void => {
    apiArea.hidden = provider.value === 'claude-subscription';
    subscriptionArea.hidden = provider.value !== 'claude-subscription';
    renderUsage(provider.value);
  };
  showProvider();
  el<HTMLElement>('extensionId').textContent = chrome.runtime.id;
  el<HTMLInputElement>('setupCommand').value = `npm run setup:native -- --browser brave --extension-id ${chrome.runtime.id}`;
  const showConsent = (): void => {
    el<HTMLElement>('consentArea').classList.toggle('needed', !dataConsent.checked);
    el<HTMLElement>('consentNeeded').hidden = dataConsent.checked;
  };
  dataConsent.checked = s.dataConsent;
  showConsent();
  apiKey.value = s.apiKey;
  model.value = s.model;
  lang.value = s.explanationLanguage;
  dualSubtitle.checked = s.dualSubtitle;
  autoPause.checked = s.autoPauseOnClick;
  pauseOnHover.checked = s.pauseOnSubtitleHover;
  truecaseSubtitle.checked = s.truecaseSubtitle;
  showTranscriptPanel.checked = s.showTranscriptPanel;

  const setStatus = (msg: string, kind: '' | 'ok' | 'err' = ''): void => {
    status.textContent = msg;
    status.className = `status ${kind}`.trim();
  };

  const persist = (): Promise<void> =>
    saveSettings({
      dataConsent: dataConsent.checked,
      provider: provider.value as AiProvider,
      apiKey: apiKey.value.trim(),
      model: model.value.trim() || s.model,
      explanationLanguage: lang.value as ExplanationLanguage,
      dualSubtitle: dualSubtitle.checked,
      autoPauseOnClick: autoPause.checked,
      pauseOnSubtitleHover: pauseOnHover.checked,
      truecaseSubtitle: truecaseSubtitle.checked,
      showTranscriptPanel: showTranscriptPanel.checked,
    });

  for (const field of [
    dataConsent, provider, apiKey, model, lang, dualSubtitle, autoPause, pauseOnHover,
    truecaseSubtitle, showTranscriptPanel,
  ]) {
    field.addEventListener('change', () => {
      showProvider();
      showConsent();
      void persist().then(() => setStatus('保存しました', 'ok'));
    });
  }

  testBtn.addEventListener('click', () => {
    void (async () => {
      await persist();
      if (!dataConsent.checked) {
        setStatus('先に「データの送信」に同意してください', 'err');
        return;
      }
      if (provider.value === 'anthropic' && !apiKey.value.trim()) {
        setStatus('APIキーを入力してください', 'err');
        return;
      }
      setStatus('確認中…');
      testBtn.disabled = true;
      const res = await sendRequest({ type: 'ping' });
      testBtn.disabled = false;
      if (res.ok) setStatus('接続成功 ✓', 'ok');
      else setStatus(`接続失敗: ${res.error}`, 'err');
    })();
  });
}

/** 新しいビルドが切り替え待ちなら、すぐ切り替えるボタンを出す。 */
async function showUpdate(): Promise<void> {
  el<HTMLElement>('updateArea').hidden = (await findNewBuild()) === null;
}

/** Cambridge を読めず予備の辞書で代用したことがあれば、最後の日時と理由を出す。 */
async function showCambridgeFailure(): Promise<void> {
  const failure = await lastCambridgeFailure();
  const line = el<HTMLElement>('cambridgeFailure');
  line.hidden = failure === null;
  if (failure) {
    line.textContent = `Cambridge の辞書を最後に読めなかった日時: ${new Date(failure.at).toLocaleString('ja-JP')}／理由: ${failure.reason}`;
  }
}

el<HTMLButtonElement>('updateNow').addEventListener('click', () => chrome.runtime.reload());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  void showUpdate();
  void showCambridgeFailure();
});
void showUpdate();
void showCambridgeFailure();

// 入力途中の設定が消えないよう、画面に出ている間は長めに待つ。
answerPresence(() => 'reading');
void init().catch((e) => console.error('[Useful Subtitle] options init failed', e));
