/**
 * 本物の利用者の操作によるクリックか。ページのスクリプトが Shadow DOM 内のボタンを
 * click()／dispatchEvent で押しても isTrusted は false になる。
 * ログインのように拡張の外（Claude Code の認証）を動かすボタンは、これが true のときだけ動かす。
 * テストではこのモジュールを差し替える（jsdom の合成クリックは常に isTrusted=false のため）。
 */
export function isUserClick(e: Event): boolean {
  return e.isTrusted;
}
