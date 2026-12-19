// A plain .html of a local folder, shown as it is (docs/folders.md "Plain HTML"):
// what the page that holds its frame (src/editor/page/web-page.mjs) and the frame's own script (src/server/content-source.mjs
// `frameScript`) agree on, as plain data and pure functions (no DOM, no Node): the widths the reader can preview the page at,
// and the problems the page reports of itself (a script that threw, a promise nobody caught, a file that did not load, a
// request the policy stopped), which the host page keeps, counts and lists.
//
// What the frame says is the page's own word, which a page can say whenever it likes and as it likes: `cleanProblem` is
// the one door it comes in by, giving back a short plain-text record or nothing; whatever draws a record draws it as
// text (textContent), never as markup.

/** The widths of the preview: `fit` the window's own, the rest a fixed width in CSS pixels (the page's media queries see it). */
export const WIDTHS = Object.freeze([
  { id: "fit", px: null },
  { id: "desktop", px: 1280 },
  { id: "tablet", px: 768 },
  { id: "phone", px: 375 },
]);
/** The width `id` names (an unknown id: fit). */
export const widthOf = (id) => WIDTHS.find((width) => width.id === id) ?? WIDTHS[0];

/** The kinds a problem is of: a script that threw, a rejected promise nobody caught, a file that did not load, a request the policy stopped. */
export const PROBLEM_KINDS = Object.freeze(["script", "promise", "resource", "csp"]);
/** What is kept: at most `entries` different problems (the rest only counted), each's words and address cut, a count capped. */
export const PROBLEM_LIMITS = Object.freeze({ entries: 50, message: 300, uri: 500, count: 1_000_000, line: 100_000_000 });

// Control characters, line and paragraph separators and the marks that turn text around (a spoofed address): one space each.
const UNSEEN = new RegExp("[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]+", "g");

/** `text` as one line of at most `max` characters (an ellipsis where it was cut, never between the halves of a pair). */
export function cut(text, max) {
  const line = String(text ?? "").replace(UNSEEN, " ").trim();
  if (line.length <= max) return line;
  let end = max - 1;
  const last = line.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${line.slice(0, end)}…`;
}

/**
 * What the frame said of a problem (`raw`: the message's body, any shape at all), kept as { kind, message, uri, line,
 * count } with text no longer than the limits and a count that is a whole number between 1 and `PROBLEM_LIMITS.count`,
 * or null when it is none. `kind: "more"` is the frame's word of how many more different problems it had than it sent
 * (count alone).
 */
export function cleanProblem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const kind = raw.kind === "more" ? "more" : typeof raw.kind === "string" && PROBLEM_KINDS.includes(raw.kind) ? raw.kind : null;
  if (!kind) return null;
  const count = Number.isInteger(raw.count) && raw.count >= 1 ? Math.min(raw.count, PROBLEM_LIMITS.count) : 1;
  if (kind === "more") return { kind, message: "", uri: "", line: 0, count };
  const line = Number.isInteger(raw.line) && raw.line >= 1 ? Math.min(raw.line, PROBLEM_LIMITS.line) : 0;
  return { kind, message: cut(raw.message, PROBLEM_LIMITS.message), uri: cut(raw.uri, PROBLEM_LIMITS.uri), line, count };
}

/** Where `uri` is, said short: a file of the folder's content source (`origin`) by its path in the folder, anything else as it is. */
export function placeOf(uri, origin) {
  if (typeof uri !== "string" || !uri) return "";
  if (typeof origin === "string" && origin && uri.startsWith(`${origin}/c/`)) {
    const rest = uri.slice(origin.length + 3).split(/[?#]/)[0].split("/").slice(2).join("/");
    try {
      return decodeURIComponent(rest) || "/";
    } catch {
      return rest || "/";
    }
  }
  return uri;
}

// A request that failed is one thing, whether the page saw its file not load or the policy stop it: by its address, no query or fragment.
const keyOf = (problem) => (problem.kind === "resource" || problem.kind === "csp" ? `net ${problem.uri.split(/[?#]/)[0]}` : `${problem.kind} ${problem.message} ${problem.uri} ${problem.line}`);

/**
 * What a page has reported: { add(raw) -> whether the list changed, clear(), list (the kept ones, in the order they came:
 * { kind, message, uri, line, count }), total (how many different problems: the kept, those past `entries` and what the
 * frame said it left out), } Same problem, one entry: its count the largest the frame said (it says its running total); a
 * request both failed and stopped by the policy (a picture of another site, held back) one entry, the policy's.
 */
export function createProblems({ entries = PROBLEM_LIMITS.entries } = {}) {
  const kept = new Map();
  const past = new Set(); // the keys of those past `entries`: counted once, whatever is said of them again
  let more = 0;
  return {
    add(raw) {
      const problem = cleanProblem(raw);
      if (!problem) return false;
      if (problem.kind === "more") {
        const was = more;
        more = Math.max(more, problem.count);
        return more !== was;
      }
      const key = keyOf(problem);
      const had = kept.get(key);
      if (had) {
        const kind = had.kind === "csp" || problem.kind !== "csp" ? had.kind : "csp";
        const next = { ...had, kind, message: kind === had.kind ? had.message : problem.message, count: Math.max(had.count, problem.count) };
        const changed = next.kind !== had.kind || next.count !== had.count;
        if (changed) kept.set(key, next);
        return changed;
      }
      if (kept.size >= entries) {
        if (past.has(key) || past.size >= entries * 20) return false;
        past.add(key);
        return true;
      }
      kept.set(key, problem);
      return true;
    },
    clear() {
      kept.clear();
      past.clear();
      more = 0;
    },
    get list() { return [...kept.values()]; },
    get total() { return kept.size + past.size + more; },
  };
}
