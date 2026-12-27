import { isNetflix, isYouTube, netflixVideoId, youtubeVideoId } from './site';
import {
  PRIME_EPISODE_INFO_SELECTOR,
  PRIME_NEXT_UP_CARD_SELECTOR,
  PRIME_TITLE_TEXT_SELECTOR,
} from '../shared/selectors';

/**
 * Prime Video の「いま見ている作品」を見分ける純粋ロジック。
 *
 * 動画を切り替えたら字幕履歴を全消去したいが、Prime は広告・プレビュー用に複数の
 * <video> を持ち、生のメディアイベントは広告でも発火する。広告で履歴を誤って消さない
 * よう、「作品が本当に変わったか」を URL 由来の作品コードと本編の尺（duration）という
 * 2つの非破壊シグナルの論理和で判定する。どちらの取りこぼしも「消えないだけ」で、
 * 誤消去は構造的に起こさない。
 */

/**
 * URL から Prime の安定した作品コードを取り出す。取れなければ ''（空文字）。
 * クエリ・ref・ハッシュ等の揺れは含めない（同一作品内の URL 微変化で誤判定しない）。
 */
export function extractContentId(href: string): string {
  if (isYouTube(href)) {
    const id = youtubeVideoId(href);
    return id ? `youtube:${id}` : '';
  }
  if (isNetflix(href)) {
    const id = netflixVideoId(href);
    return id ? `netflix:${id}` : '';
  }
  // 1) GTI（エピソード単位で最も精密）: amzn1.dv.gti.<token>
  const gti = href.match(/amzn1\.dv\.gti\.[A-Za-z0-9-]+/);
  if (gti) return gti[0];
  // 2) ASIN: /gp/video/detail/<id> | /detail/<id> | /dp/<id> のパス位置のトークン
  const asin = href.match(/\/(?:gp\/video\/detail|detail|dp)\/([A-Za-z0-9]{6,})/);
  if (asin) return asin[1];
  return '';
}

export interface TitleSwitchInput {
  /** extractContentId(location.href) の結果。取れなければ ''。 */
  id: string;
  /** 本編 video の duration（秒）。未ロードは NaN、ライブは Infinity でよい。 */
  durationRaw: number;
}

export interface TitleSwitchDetector {
  /** 作品が切り替わったと判定したら true（＝履歴を消すべき）。基準も更新する。 */
  check(input: TitleSwitchInput): boolean;
  /**
   * プレイヤーに出ている「番組名＋話」のラベル（{@link readPrimeTitleLabel}）で切替を判定する。
   * 前に見えたラベルと違えば true。読めない（null）ときは何もしない。尺がまったく同じ話どうしを
   * 見分けるためのもの。ラベルはコントロールが出ている間しか読めないので、切替に気づくのが
   * 遅れることがある（呼び出し側は、新しい話の行を残して消すこと）。
   */
  checkLabel(label: string | null): boolean;
}

export interface TitleSwitchOptions {
  /** YouTube・Netflix は動画 ID だけで判定し、広告・ライブによる尺の変化を無視する。 */
  useDuration?: boolean;
  /** 本編とみなす最低尺（秒）。これ未満の duration は尺シグナルとして無視。既定 300。 */
  minTitleSeconds?: number;
  /**
   * 尺が「変わった」とみなす差の閾値（秒）。この値以上の差で切替とみなす。既定 0.5。
   * Prime の尺は整数秒で、同じ話なら値は揺れない。一方、シーズンページは全話で URL が同じで、
   * 隣の話と尺が 1 秒しか違わないことがある（Lost S2 第3話 2641 秒・第4話 2642 秒）。
   * 以前の「1 秒より大きい差」ではこれを同じ話とみなし、前の話の字幕履歴が残って混ざった。
   */
  durationToleranceSeconds?: number;
}

/**
 * 直近の作品コード・本編尺を保持し、「id 変化」または「尺が閾値以上の別値へ変化」で
 * 切替（true）と判定する。短尺（広告）・NaN・Infinity の尺は無視。初回は基準確立のみ。
 */
export function createTitleSwitchDetector(opts: TitleSwitchOptions = {}): TitleSwitchDetector {
  const minTitleSeconds = opts.minTitleSeconds ?? 300;
  const tol = opts.durationToleranceSeconds ?? 0.5;

  let lastId: string | null = null;
  let lastDuration: number | null = null;
  // 最後に読めた「番組名＋話」のラベル（まだ一度も読めていなければ null）。id・尺で切替を
  // 検知しても消さない。新しい話のラベルが見えたときにもう一度 true になるが、呼び出し側は
  // その読み込み以降の行を残して消すので、尺で消した後なら何も消えない（二重に消しても無害）。
  let lastLabel: string | null = null;

  return {
    check({ id, durationRaw }: TitleSwitchInput): boolean {
      // 本編とみなせる尺だけを尺シグナルとして採用（広告・短尺・未ロードは除外）。
      const qualifies = opts.useDuration !== false && Number.isFinite(durationRaw) && durationRaw >= minTitleSeconds;
      const effDur = qualifies ? durationRaw : null;

      const hasBaseline = lastId !== null || lastDuration !== null;
      const idChanged = id !== '' && lastId !== null && id !== lastId;
      const durChanged =
        effDur !== null && lastDuration !== null && Math.abs(effDur - lastDuration) >= tol;
      const switched = hasBaseline && (idChanged || durChanged);

      // 基準更新: 空文字は良い基準を上書きしない／短尺・NaN は尺基準を上書きしない。
      if (id !== '') lastId = id;
      if (effDur !== null) lastDuration = effDur;

      return switched;
    },
    checkLabel(raw: string | null): boolean {
      const label = normalizeLabel(raw);
      if (!label || label === lastLabel) return false;
      const switched = lastLabel !== null;
      lastLabel = label;
      return switched;
    },
  };
}

const normalizeLabel = (label: string | null): string => (label ?? '').replace(/\s+/g, ' ').trim();

/**
 * Prime のプレイヤー左上にある「番組名」と「話（S2 E4 Everybody Hates Hugo など）」を読み、
 * 「Lost / S2 E4 Everybody Hates Hugo」の形で返す。映画など話の表示が無ければ番組名だけ。
 * どちらも、コントロール（再生ボタンなど）が出ている間しかページに無い。無ければ null。
 * 終盤に出る「次のエピソード」カードの中の表示は、次の話のものなので読まない。
 */
export function readPrimeTitleLabel(root: ParentNode): string | null {
  const pick = (selector: string): string => {
    for (const el of root.querySelectorAll(selector)) {
      if (el.closest(PRIME_NEXT_UP_CARD_SELECTOR)) continue;
      const text = normalizeLabel(el.textContent);
      if (text) return text;
    }
    return '';
  };
  const label = [pick(PRIME_TITLE_TEXT_SELECTOR), pick(PRIME_EPISODE_INFO_SELECTOR)].filter(Boolean).join(' / ');
  return label || null;
}
