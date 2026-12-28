import { blockPlaybackIfMarked } from '../shared/holdPlayback';

// ページ側（manifest の world: MAIN）で動く。chrome.* は使えない。
blockPlaybackIfMarked();
