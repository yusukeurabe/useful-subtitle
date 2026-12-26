/**
 * Mac 上のフォルダ（dist/）に新しいビルドがあれば、そのバージョンを返す。無ければ null。
 * フォルダから読み込んだ拡張機能では、manifest.json をいつ読んでもディスク上の最新の中身が返るので、
 * 動作中のバージョンと比べれば分かる。
 */
export async function findNewBuild(): Promise<string | null> {
  try {
    const res = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
    const { version } = (await res.json()) as { version?: unknown };
    return typeof version === 'string' && version !== chrome.runtime.getManifest().version ? version : null;
  } catch {
    return null; // ビルドの入れ替え中など。次の確認でやり直す。
  }
}
