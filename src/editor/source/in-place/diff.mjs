// The hunks between two HTML texts, by a diff of their tokens
// (a tag, a comment, a run of text; a run of text cut further at blanks and punctuation, so that a word typed in a long
// paragraph is a small hunk). Myers' O(ND) diff on the tokens between the common start and end, a cap on D (a diff
// that would take more than MAX_D steps is one hunk over all of that middle: correct, only wider). (docs/editor.md "Writing back in place".)

const TOKEN = /<!--[\s\S]*?(?:-->|$)|<[^>]*>?|[^<\s，。、；：！？,.;:!?()（）]+|[\s，。、；：！？,.;:!?()（）]/g;
const MAX_D = 4000;
const CONTEXT = 600;

function tokensOf(text) {
  const starts = [];
  const words = [];
  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(text); match; match = TOKEN.exec(text)) {
    if (match[0] === "") { TOKEN.lastIndex++; continue; }
    starts.push(match.index);
    words.push(match[0]);
  }
  starts.push(text.length);
  return { starts, words };
}

/**
 * The hunks that make `b` of `a`: [{ aStart, aEnd, bStart, bEnd }] (character offsets), in order, none touching another
 * (two hunks have at least one equal token between them).
 */
export function tokenDiff(a, b) {
  if (a === b) return [];
  // The common start and end, by characters, cut back to a token's edge.
  let head = 0;
  const most = Math.min(a.length, b.length);
  while (head < most && a.charCodeAt(head) === b.charCodeAt(head)) head++;
  let tail = 0;
  while (tail < most - head && a.charCodeAt(a.length - 1 - tail) === b.charCodeAt(b.length - 1 - tail)) tail++;
  // Back to a place that is a tag's edge in both (a "<" or after a ">"), so the middle's tokens are whole.
  while (head > 0 && !(a[head] === "<" || a[head - 1] === ">")) head--;
  while (tail > 0 && !(a[a.length - tail - 1] === ">" || a[a.length - tail] === "<")) tail--;
  // Some of the common text around kept in the middle (CONTEXT characters, back to a tag's edge), so that a run slid to a
  // block's edges (slid) may go into it: a deleted paragraph's tail and the next one's start are the same tokens as its own.
  let from = Math.max(0, head - CONTEXT);
  while (from < head && !(a[from] === "<" || (from > 0 && a[from - 1] === ">"))) from++;
  head = from;
  let to = Math.max(0, tail - CONTEXT);
  while (to < tail && !(a[a.length - to - 1] === ">" || a[a.length - to] === "<")) to++;
  tail = to;
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const ta = tokensOf(midA);
  const tb = tokensOf(midB);
  const ids = new Map();
  const idOf = (word) => {
    let id = ids.get(word);
    if (id === undefined) ids.set(word, (id = ids.size));
    return id;
  };
  const xs = Int32Array.from(ta.words, idOf);
  const ys = Int32Array.from(tb.words, idOf);
  const found = patience(xs, ys, ta.words); // [[i0, i1, j0, j1]] token ranges that differ
  if (found === null) return [{ aStart: head, aEnd: a.length - tail, bStart: head, bEnd: b.length - tail }];
  const ops = slid(found, xs, ys, [...ids.keys()]);
  return ops.map(([i0, i1, j0, j1]) => ({
    aStart: head + ta.starts[i0], aEnd: head + ta.starts[i1],
    bStart: head + tb.starts[j0], bEnd: head + tb.starts[j1],
  }));
}

// A token worth anchoring on: words (not blanks, punctuation, or a bare end tag, which repeat everywhere).
const anchorable = (word) => word.length > 1 && !/^\s+$/.test(word) && !/^<\/\w+>$/.test(word);

// Patience diff: the tokens that stand once in each (anchorable), their longest common subsequence the anchors (a block
// moved is a deletion and an insertion, never a shift of everything between); Myers between each two anchors. The ranges
// that differ, [[i0, i1, j0, j1]], or null when a stretch between anchors is past MAX_D.
function patience(xs, ys, words) {
  const count = new Map(); // id -> [in xs, in ys, at in xs, at in ys]
  for (let i = 0; i < xs.length; i++) {
    const entry = count.get(xs[i]) ?? [0, 0, -1, -1];
    entry[0]++;
    entry[2] = i;
    count.set(xs[i], entry);
  }
  for (let j = 0; j < ys.length; j++) {
    const entry = count.get(ys[j]);
    if (!entry) continue;
    entry[1]++;
    entry[3] = j;
  }
  const pairs = [];
  for (const [, [cx, cy, i, j]] of count) if (cx === 1 && cy === 1 && anchorable(words[i])) pairs.push([i, j]);
  pairs.sort((p, q) => p[0] - q[0]);
  // Longest increasing subsequence of the ys positions (patience sorting).
  const tails = [];
  const back = new Int32Array(pairs.length).fill(-1);
  for (let k = 0; k < pairs.length; k++) {
    const y = pairs[k][1];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]][1] < y) lo = mid + 1;
      else hi = mid;
    }
    back[k] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = k;
  }
  const anchors = [];
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = back[k]) anchors.push(pairs[k]);
  anchors.reverse();
  // Myers on each stretch between anchors (and before the first, after the last).
  const ranges = [];
  let [pi, pj] = [0, 0];
  for (const [ai, aj] of [...anchors, [xs.length, ys.length]]) {
    if (ai > pi || aj > pj) {
      const part = myers(xs.subarray(pi, ai), ys.subarray(pj, aj));
      if (part === null) return null;
      for (const [i0, i1, j0, j1] of part) ranges.push([pi + i0, pi + i1, pj + j0, pj + j1]);
    }
    [pi, pj] = [ai + 1, aj + 1];
  }
  // Ranges that touch merged (an anchor between them is equal, so only those meeting end to start).
  const merged = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && last[1] === range[0] && last[3] === range[2]) { last[1] = range[1]; last[3] = range[3]; } else merged.push([...range]);
  }
  return merged;
}

// A block's edges, as a slid run of tokens prefers them: a start tag first in it, an end tag or a blank last, an end tag or a
// blank before it.
const opens = (word) => /^<[a-z]/i.test(word);
const closes = (word) => /^<\/\w+>$/.test(word) || /^\s+$/.test(word);
const edgeScore = (run, before) => (run.length ? (opens(run[0]) ? 2 : 0) + (closes(run.at(-1)) ? 1 : 0) : 0) + (before === undefined || closes(before) ? 1 : 0);

// Each range that only deletes or only inserts, slid along the equal tokens around it to where its edges are a block's (a
// deletion of a paragraph is the paragraph's tags and words, never its tail and the next paragraph's start tag, which the
// same tokens could be: the next block, untouched, kept whole; rules.html's case, 2a): a run [p, q) of one side can go one
// token left while its last token is the one before it, one right while its first is the one after it, never past the
// range before or after it. The place with the best edges (edgeScore) wins, the place found where they score alike.
// `words`: each token id's text.
function slid(ranges, xs, ys, words) {
  return ranges.map((range, at) => {
    const [i0, i1, j0, j1] = range;
    const deleting = j0 === j1 && i1 > i0;
    if (!deleting && !(i0 === i1 && j1 > j0)) return range;
    const side = deleting ? xs : ys;
    const [p, q] = deleting ? [i0, i1] : [j0, j1];
    const previous = ranges[at - 1];
    const next = ranges[at + 1];
    // How far it may go: the equal stretch between the ranges around it, on both sides at once (one equal token kept between
    // it and a range beside it: hunks never touch).
    const leftMost = previous ? Math.min(i0 - previous[1], j0 - previous[3]) - 1 : Math.min(i0, j0);
    const rightMost = next ? Math.min(next[0] - i1, next[2] - j1) - 1 : Math.min(xs.length - i1, ys.length - j1);
    const text = (from, to) => Array.from(side.subarray(from, to), (id) => words[id]);
    let best = 0;
    let score = edgeScore(text(p, q), words[side[p - 1]]);
    for (let shift = -1; shift >= -leftMost && side[q + shift] === side[p + shift]; shift--) {
      const now = edgeScore(text(p + shift, q + shift), words[side[p + shift - 1]]);
      if (now > score) [best, score] = [shift, now];
    }
    for (let shift = 1; shift <= rightMost && side[p + shift - 1] === side[q + shift - 1]; shift++) {
      const now = edgeScore(text(p + shift, q + shift), words[side[p + shift - 1]]);
      if (now > score) [best, score] = [shift, now];
    }
    return [i0 + best, i1 + best, j0 + best, j1 + best];
  });
}

// Myers' greedy diff of two arrays of ints: the ranges that differ, [[i0, i1, j0, j1]], or null past MAX_D.
function myers(xs, ys) {
  const n = xs.length;
  const m = ys.length;
  // A common start and end of tokens.
  let s = 0;
  while (s < n && s < m && xs[s] === ys[s]) s++;
  let e = 0;
  while (e < n - s && e < m - s && xs[n - 1 - e] === ys[m - 1 - e]) e++;
  const N = n - s - e;
  const M = m - s - e;
  if (N === 0 && M === 0) return [];
  if (N === 0 || M === 0) return [[s, s + N, s, s + M]];
  const max = Math.min(N + M, MAX_D);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace = [];
  let found = -1;
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2)); // v[k] for k in [-d-1, d+1] before this step
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < N && y < M && xs[s + x] === ys[s + y]) { x++; y++; }
      v[offset + k] = x;
      if (x >= N && y >= M) { found = d; break; }
    }
    if (found >= 0) break;
  }
  if (found < 0) return null;
  // Back through the trace: the path's snakes, then the ranges between them.
  const edits = []; // [x, y] points of the path, from the end
  let x = N;
  let y = M;
  for (let d = found; d > 0; d--) {
    const before = trace[d]; // v before step d, indices k + d + 1
    const k = x - y;
    const get = (kk) => before[kk + d + 1];
    const down = k === -d || (k !== d && get(k - 1) < get(k + 1));
    const prevK = down ? k + 1 : k - 1;
    const prevX = get(prevK);
    const prevY = prevX - prevK;
    const startX = down ? prevX : prevX + 1;
    const startY = startX - k;
    // The snake from (startX, startY) to (x, y) is equal; the step from (prevX, prevY) to (startX, startY) is an edit.
    edits.push({ x0: prevX, y0: prevY, x1: startX, y1: startY, snakeEnd: [x, y] });
    x = prevX;
    y = prevY;
  }
  edits.reverse();
  // Merge consecutive single steps into ranges (no equal token between them).
  const ranges = [];
  for (const step of edits) {
    const last = ranges.at(-1);
    if (last && last[1] === step.x0 && last[3] === step.y0) {
      last[1] = step.x1;
      last[3] = step.y1;
    } else ranges.push([step.x0, step.x1, step.y0, step.y1]);
  }
  return ranges.map(([i0, i1, j0, j1]) => [s + i0, s + i1, s + j0, s + j1]);
}
