// End rhymes of lyric lines (Karl: "the best lyrics rhyme at the end of the line, 4 lines"): a rough phonetic key of a line's last
// word, the rhyme scheme of a block ("AABB", "AAAB") and a score of how well the lines rhyme. Spelling-based, for German first
// (Gewalt / Halt / kalt, verlier / erfrier, schallern / ballern, sacken / Hakken), rough for English, Spanish and Portuguese.

const VOWELS = 'aeiouyäöüáéíóúàèìòùâêîôûãõ';
const isVowel = (c: string) => VOWELS.includes(c);
/** German schwa endings: "-e", "-en", "-er", "-ern", "-el" … rhyme on the vowel before them. */
const SCHWA_TAILS = new Set(['', 'n', 'r', 'rn', 'l', 'ln', 'm', 's', 'nd', 'rs', 'ns', 'st', 'rt', 't']);

/** The last word of a line, lower case, letters only. */
export function lastWord(line: string): string {
  const words = line.toLowerCase().normalize('NFC').match(/[a-zäöüßáéíóúàèìòùâêîôûãõñç]+/g);
  return words ? words[words.length - 1] : '';
}

/** Spelling turned into rough sound: double consonants, ck, tz, ph, dt, ß, silent h after a vowel, ei/ai, eu/äu, English ee/ea. */
function sound(word: string): string {
  let w = word
    .replace(/ß/g, 'ss')
    .replace(/ck/g, 'k')
    .replace(/tz/g, 'z')
    .replace(/ph/g, 'f')
    .replace(/dt\b/g, 't')
    .replace(/th/g, 't')
    .replace(/(ei|ai|ey|ay)/g, 'ai')
    .replace(/(eu|äu|oy)/g, 'oi')
    .replace(/(ee|ea)/g, 'ii')
    .replace(/([aeiouäöü])h(?![aeiouäöü])/g, '$1');
  w = w.replace(/([^aeiouyäöü])\1+/g, '$1'); // double consonants
  w = w.replace(/d$/, 't').replace(/g$/, 'k').replace(/b$/, 'p'); // final devoicing
  return w;
}

/** The rhyme key of a word: its last stressed vowel and everything after it ("Gewalt" → "alt", "schallern" → "alern"). */
export function rhymeKey(word: string): string {
  const w = sound(word);
  if (!w) return '';
  // vowel groups as [start, end)
  const groups: [number, number][] = [];
  for (let i = 0; i < w.length; ) {
    if (isVowel(w[i])) {
      let j = i;
      while (j < w.length && isVowel(w[j])) j++;
      groups.push([i, j]);
      i = j;
    } else i++;
  }
  if (!groups.length) return w;
  let [start] = groups[groups.length - 1];
  const last = w.slice(start, groups[groups.length - 1][1]);
  const tail = w.slice(groups[groups.length - 1][1]);
  if (last === 'e' && SCHWA_TAILS.has(tail) && groups.length > 1) start = groups[groups.length - 2][0];
  return w.slice(start);
}

/** The vowel of a key ("alt" → "a"): two words with the same vowel but other consonants are a near rhyme (assonance). */
const vowelOf = (key: string) => (key.match(/^[aeiouyäöüáéíóúàèìòùâêîôûãõ]+/) ?? [''])[0];

/** 1 = rhyme, 0.5 = near rhyme (same vowel), 0 = none. The same word twice counts as a rhyme: repetition is a hook. */
export function rhymeOf(a: string, b: string): number {
  const ka = rhymeKey(lastWord(a));
  const kb = rhymeKey(lastWord(b));
  if (!ka || !kb) return 0;
  if (ka === kb) return 1;
  // "-alt" vs "-alten", "-ier" vs "-ieren": one ends where the other goes on with a schwa ending
  if (ka.startsWith(kb) || kb.startsWith(ka)) {
    const rest = (ka.length > kb.length ? ka.slice(kb.length) : kb.slice(ka.length));
    if (/^e[nrs]?$/.test(rest)) return 1;
  }
  const va = vowelOf(ka);
  return va && va === vowelOf(kb) ? 0.5 : 0;
}

/** The rhyme scheme of lines ("AABB", "AAAB", "ABAB"): a letter per rhyme sound, only full rhymes count. */
export function rhymeScheme(lines: string[]): string {
  const letters: string[] = [];
  const firsts: string[] = [];
  for (const line of lines) {
    let at = firsts.findIndex((f) => rhymeOf(f, line) === 1);
    if (at < 0) {
      firsts.push(line);
      at = firsts.length - 1;
    }
    letters.push(String.fromCharCode(65 + Math.min(at, 25)));
  }
  return letters.join('');
}

/**
 * How well the lines rhyme at their ends, 0..1: per block of 4 lines (2 for a couplet) the share of lines whose end rhymes with
 * another line of the block (a near rhyme counts half). "In deinem Herzen nur Gewalt / … Halt / … kalt / … Dunkelheit" = 0.75.
 */
export function rhymeScore(lines: string[]): number {
  if (lines.length < 2) return 0;
  const size = lines.length % 4 === 0 || lines.length > 4 ? 4 : lines.length;
  let total = 0;
  let count = 0;
  for (let b = 0; b < lines.length; b += size) {
    const block = lines.slice(b, b + size);
    if (block.length < 2) break;
    for (let i = 0; i < block.length; i++) {
      let best = 0;
      for (let j = 0; j < block.length; j++) if (j !== i) best = Math.max(best, rhymeOf(block[i], block[j]));
      total += best;
      count++;
    }
  }
  return count ? total / count : 0;
}
