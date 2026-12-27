import { LETTERS } from './letters';

/**
 * 話し言葉の「in'」（-ing の g を落とした形。traipsin' → traipsing、nothin' → nothing）の判定。
 * Cambridge に in' の形のページは無く、引くと辞書のトップへ転送されるため、-ing の形に戻して引く。
 */

// 元から in で終わる語。後ろの ' は閉じ引用符（'near the cabin'）とみなす。
// 英単語リストから機械的に作らないこと：tellin・pickin・layin なども古語・方言として載っていて、省略形まで外れてしまう。
// in の前に母音が無い語（thin・skin・win など）は DROPPED_G_RE で外れるので、ここには書かない。
const IN_WORDS = new Set(
  (
    'again begin cabin ruin cousin captain certain curtain fountain mountain bargain britain spain villain ' +
    'main pain rain brain train gain vain stain drain chain grain plain strain sprain slain swain lain fain ' +
    'remain contain maintain explain complain obtain retain sustain entertain ascertain attain abstain detain ' +
    'pertain refrain restrain constrain domain terrain porcelain chaplain chieftain chamberlain ' +
    'join coin loin groin rejoin adjoin conjoin purloin sirloin tenderloin heroin vein rein skein ' +
    'within wherein therein herein ' +
    'basin raisin resin satin latin matin robin coffin muffin puffin griffin dolphin paraffin elfin ' +
    'margin origin virgin penguin sequin mannequin harlequin assassin moccasin toxin dioxin ' +
    'penicillin insulin aspirin protein casein vitamin melatonin serotonin hemoglobin cumin jasmin ' +
    'pumpkin napkin bumpkin catkin gherkin jerkin firkin munchkin lambkin mandarin tamarin saccharin glycerin ' +
    'goblin hobgoblin gremlin javelin zeppelin violin mandolin kaolin lanolin gelatin keratin bulletin ' +
    'cretin rosin urchin admin login plugin bitcoin florin tannin statin melanin lectin pectin pepsin ' +
    'trypsin myosin elastin dentin mescalin muslin marlin merlin poplin tarpaulin ' +
    'kevin martin austin justin benjamin colin calvin edwin erin caitlin kaitlin franklin marvin melvin alvin ' +
    'darwin lenin stalin putin rasputin odin quentin corbin devin gavin irvin ervin mervin rubin levin larkin ' +
    'baldwin godwin goodwin corwin dustin tobin fagin aladdin berlin dublin turin pekin ' +
    'chaplin joplin collin augustin valentin'
  ).split(/\s+/),
);

// 後ろに 's が付いた形（somethin's）や ' を略した形（nothin）でも g を補う、決まった語。
// cabin's のような所有格と見分けがつかないので、他の語には広げない。
const KNOWN_DROPPED = new Set(['somethin', 'nothin', 'anythin', 'everythin', 'mornin', 'evenin', 'darlin']);

const DROPPED_G_RE = new RegExp(`^([${LETTERS}\\-]*[${LETTERS}])in'$`);
const VOWEL_RE = /[aeiouy\u00C0-\u024F]/;

/** g を落とした形なら -ing の形（小文字）を返す。違えば null。’ と ' は同じに扱う。 */
export function restoreDroppedG(word: string): string | null {
  const w = word.replace(/’/g, "'").toLowerCase();
  const plain = w.replace(/'s?$/, '');
  if (KNOWN_DROPPED.has(plain)) return `${plain}g`;
  const m = DROPPED_G_RE.exec(w);
  if (!m) return null;
  // built-in'・drive-in' などは最後の要素で判定する（good-lookin' → good-looking）。
  const stem = m[1].slice(m[1].lastIndexOf('-') + 1);
  if (stem.length < 2 || !VOWEL_RE.test(stem) || IN_WORDS.has(`${stem}in`)) return null;
  return `${m[1]}ing`;
}

// 開きの引用符（行頭か空白・記号の後ろにあり、英字が続く '）。'cause・'em のような語頭の省略は数えない。
const OPEN_QUOTE_RE = new RegExp(
  `(?:^|[^${LETTERS}0-9'’])['‘’](?!(?:cause|cuz|coz|em|til|till|bout|round|n|tis|twas|kay|er|im)(?![${LETTERS}]))(?=[${LETTERS}])`,
  'i',
);

/**
 * 字幕 line の start〜end にある語の直後の ' が、省略の ' か（語の一部に含めるか）。
 * 引用の中で大文字始まりの語（'I saw Gwendolin'）は、リストに無い人名・地名の後ろの閉じ引用符とみなす。
 * ただし、その後ろに別の閉じ引用符があれば省略とみなす（'Goin' home'）。
 */
export function hasDroppedGApostrophe(line: string, start: number, end: number): boolean {
  if (!/['’]/.test(line.charAt(end))) return false;
  const word = line.slice(start, end);
  if (!restoreDroppedG(`${word}'`)) return false;
  const capitalized = /^[A-Z].*[a-z]/.test(word);
  if (!capitalized || !OPEN_QUOTE_RE.test(line.slice(0, end))) return true;
  return new RegExp(`[^\\s]['’](?![${LETTERS}])`).test(line.slice(end + 1));
}
