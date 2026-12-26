import { commonRun } from "./merge.mjs";

// What two texts say apart, as a reader is shown it: the words an Agent added and took out (changes/words.mjs, 历史版本's
// view of a version too), the two versions on a conflict's card (conflicts.mjs) and a property's value (front-bar/rows.mjs).
// It decides nothing that is written: what goes into a file is merged by merge.mjs, which this only reads.
//
// Words are found shared one by one (commonRun), and then read as a person reads them:
//   - a word or a number the diff cut into is one word: 1,250 made 1,480 is the whole number, doesnt made doesn't the word;
//   - a phrase, a clause or a sentence replaced is one run added and one taken out, not pieces held apart by what the two
//     happen to share: "Temple of Heaven" for "Forbidden City", never "Temple", "Forbidden", " ", "of Heaven", "City" (the
//     website's sample, 2026-12-25). What stands between two changes joins them where it weighs little beside both (`weigh`,
//     `joins`): a space, a comma, a short word or two between single words; up to three words within a passage rewritten.
//     Between two changes of one word each, a word, the end of a sentence or a bracket keeps them two.

const HAN = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}`;
const LETTERS = String.raw`(?:(?![${HAN}])[\p{L}\p{M}\p{N}])+`;
// A word of any alphabet or a number, whole: doesn't, DATA_DIR, 1,250.00, 14:30, 0.5.3 (a hyphen parts two words).
const WORD = String.raw`${LETTERS}(?:(?:['’_]|(?<=\p{N})[.,:](?=\p{N}))${LETTERS})*`;
const WORDS = new RegExp(WORD, "gu");
const LETTER = new RegExp(LETTERS, "u");
const PIECES = new RegExp(String.raw`(?<word>${WORD})|(?<char>[${HAN}])|(?<formula>[\ue000-\uf8ff])|(?<stop>[。！？；\n()\[\]{}（）「」『』《》【】“”]|[.!?;](?=\s))|(?<mark>\S)`, "gu");
const EAST = new RegExp(String.raw`[${HAN}\u3000-\u303f\uff00-\uffef]`, "u"); // these and their punctuation: a line breaks among them by itself
const CLINGS = /[\p{Pe}\p{Pf}.,;:!?%…'’]/u; // never the first of a line
const LITTLE = /^[的了和与及或在是也就都把被而之着个]$/u;

const JOIN_SHARE = 0.5; // what joins two changes weighs at most this much of the lighter of them
const JOIN_MOST = 3; // and never more than this: about three words

// How much of a sentence `text` is, in words: a word or a number 1, a word of up to three letters (of, the, and; de, und) a
// quarter, a Chinese or Japanese character half a word and a grammatical one (的, 了, 和) less, a punctuation mark next to
// nothing, a space nothing. The end of a sentence, a line's or a bracket counts as a word: it sets what is on either side
// apart. A formula (changes/words.mjs gives each a character of its own) joins nothing, and nothing is joined to it: its
// drawing is marked whole, and one taken out is not shown.
function weigh(text) {
  let sum = 0;
  for (const { groups } of text.matchAll(PIECES)) {
    if (groups.formula) return Infinity;
    if (groups.word) sum += groups.word.length <= 3 && !/\p{N}/u.test(groups.word) ? 0.25 : 1;
    else if (groups.char) sum += LITTLE.test(groups.char) ? 0.3 : 0.5;
    else sum += groups.stop ? 1 : 0.15;
  }
  return sum;
}

// Whether `gap`, words both texts have, stands inside one replacement made of the changes on either side of it.
function joins(left, gap, right) {
  const replaced = (part) => Boolean(part.ins.trim() && part.del.trim());
  // Words added on both sides (or taken out on both): the gap stays as it is, never shown taken out and added again.
  if (!(left.ins + right.ins).trim() || !(left.del + right.del).trim()) return false;
  // What a change weighs: the heavier of its two sides, a word however short a whole one ("cat" for "dog").
  const size = (part) => Math.max(weigh(part.ins), weigh(part.del), LETTER.test(part.ins + part.del) ? 1 : 0);
  const [one, two] = [size(left), size(right)];
  if (one === Infinity || two === Infinity) return false; // a formula
  const lighter = Math.min(one, two);
  const weight = weigh(/^\s/.test(right.ins || right.del) ? `${gap} ` : gap); // a full stop before a space the change begins with ends a sentence too
  if (weight > 0 && lighter < 2 && !replaced(left) && !replaced(right)) return false; // a word added here, another taken out there
  return weight <= Math.min(JOIN_SHARE * lighter, JOIN_MOST);
}

// Two changes and what stands between them, as fewer pieces, or null. Words added on both sides of a space or a comma are
// one run with it where they end or begin with the same ("Gallery[,] [it ]keeps" is "Gallery[, it] keeps").
function joined(left, gap, right) {
  const side = !left.del && !right.del ? "ins" : !left.ins && !right.ins ? "del" : null;
  if (side && !/[\p{L}\p{N}\ue000-\uf8ff]/u.test(gap)) {
    const [one, two] = [left[side], right[side]];
    if (two.endsWith(gap)) return [{ ...left, [side]: one + gap + two.slice(0, -gap.length) }, { same: gap }];
    if (one.startsWith(gap)) return [{ same: gap }, { ...left, [side]: one.slice(gap.length) + gap + two }];
  }
  return joins(left, gap, right) ? [{ ins: left.ins + gap + right.ins, del: left.del + gap + right.del }] : null;
}

// `parts` ({ same } or { ins, del }) with `part` after them, what both have on either side of nothing one piece.
function put(parts, part) {
  if (part.same === undefined) parts.push(part);
  else if (!part.same) return;
  else if (parts.at(-1)?.same !== undefined) parts[parts.length - 1] = { same: parts.at(-1).same + part.same };
  else parts.push(part);
}

function phrased(parts) {
  let now = parts;
  for (let count = Infinity; now.length < count;) {
    count = now.length;
    const next = [];
    for (const part of now) {
      put(next, part);
      while (next.length > 2 && next.at(-1).same === undefined) {
        const fewer = joined(next.at(-3), next.at(-2).same, next.at(-1));
        if (!fewer) break;
        next.length -= 3;
        for (const each of fewer) put(next, each);
      }
    }
    now = next;
  }
  // A space both runs of a replacement begin or end with is no part of it.
  const out = [];
  for (const part of now) {
    const { ins, del } = part;
    if (!ins?.trim() || !del?.trim()) {
      put(out, part);
      continue;
    }
    const lead = /^\s*/.exec(ins)[0];
    const tail = /\s*$/.exec(ins)[0];
    const [from, to] = [del.startsWith(lead) ? lead.length : 0, del.endsWith(tail) ? tail.length : 0];
    put(out, { same: ins.slice(0, from) });
    put(out, { ins: ins.slice(from, ins.length - to), del: del.slice(from, del.length - to) });
    put(out, { same: ins.slice(ins.length - to) });
  }
  return out;
}

// The pairs of `shared` but those inside a word that is not the same whole on both sides.
function wholeWords(a, b, shared) {
  const spans = (list) => {
    const starts = new Map();
    let length = 0;
    list.forEach((token, index) => {
      starts.set(length, index);
      length += token.length;
    });
    starts.set(length, list.length);
    return [...list.join("").matchAll(WORDS)].map((word) => [starts.get(word.index), starts.get(word.index + word[0].length)]).filter(([from, to]) => to - from > 1);
  };
  const [there, back] = [new Map(shared), new Map(shared.map(([x, y]) => [y, x]))];
  const sides = [[spans(a), there, back], [spans(b), back, there]];
  for (let cut = true; cut;) {
    cut = false;
    for (const [words, own, other] of sides) {
      for (const [from, to] of words) {
        const held = [];
        for (let at = from; at < to; at++) if (own.has(at)) held.push(at);
        if (held.length === 0 || (held.length === to - from && held.every((at) => own.get(at) - at === own.get(from) - from))) continue;
        for (const at of held) {
          other.delete(own.get(at));
          own.delete(at);
        }
        cut = true;
      }
    }
  }
  return [...there];
}

/**
 * Whether a line needs a place to break before `gone`, the words taken out as they are drawn right after `before` (the
 * character there: the last of the words added in their stead, or one a space parted from them): the two stand against each
 * other with no space, and a narrow line would break inside a word ("Temple of HeavenF|orbidden City", 2026-12-25).
 */
export function breaksBefore(before, gone) {
  const [last, first] = [[...(before ?? "")].at(-1) ?? "", [...gone][0] ?? ""];
  return /\S/.test(last) && /\S/.test(first) && !EAST.test(last + first) && !CLINGS.test(first);
}

/**
 * A word diff of two texts, the reader's version against the file's (the conflict card's), or an Agent's baseline against
 * the page (changes/): runs of { tag, text }, tag null for words both have, "del" for the reader's alone and "ins" for the
 * file's alone (an ins before the del it stands beside). The runs give both texts back whole: those but "ins" are `mine`,
 * those but "del" `theirs`, up to the 1500 words of each it reads. Compared are runs of letters and digits, spaces, single
 * other characters (each Chinese character on its own), and then joined as the header says; `phrases` false: as compared.
 */
export function wordDiff(mine, theirs, { phrases = true } = {}) {
  const tokens = (text) => (text.match(/[A-Za-z0-9]+|\s+|[^A-Za-z0-9\s]/gu) ?? []).slice(0, 1500);
  const a = tokens(mine);
  const b = tokens(theirs);
  const shared = commonRun(a, b);
  const parts = [];
  let [i, j] = [0, 0];
  for (const [x, y] of [...(phrases ? wholeWords(a, b, shared) : shared), [a.length, b.length]]) {
    if (x > i || y > j) put(parts, { ins: b.slice(j, y).join(""), del: a.slice(i, x).join("") });
    if (x < a.length) put(parts, { same: a[x] });
    [i, j] = [x + 1, y + 1];
  }
  return (phrases ? phrased(parts) : parts).flatMap(({ same, ins, del }) => (same !== undefined ? [{ tag: null, text: same }]
    : [{ tag: "ins", text: ins }, { tag: "del", text: del }].filter((run) => run.text)));
}
