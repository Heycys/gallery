import { Composer, Lexer, Parser, isAlias, isMap, isPair, isScalar, isSeq } from "yaml";
import { TEXT_EDIT_LIMIT } from "../../shared/text-tiers.mjs";
import { shownText } from "../../shared/text-units.mjs";

// A YAML file's outline and its syntax problems (docs/folders.md
// "Plain text"), read on the server within a budget, never for a file of any other format: imported (dynamically) only when a
// YAML page asks for its outline (src/server/text-kinds/yaml.mjs) or `gallery check` checks a YAML file (src/cli/plain-docs.mjs,
// within its own budget: YAML_CHECK_BUDGET, no outline). A Markdown file's front matter reads YAML by the `yaml` package itself
// (../markdown/front-matter.mjs), never by this module: `outlineCounter()` says how many times this module was loaded and how
// many outlines it made (tests/unit/yaml-surface.mjs: none while a Markdown page is opened).
//
// What it reads is the file's text as the text surface shows it (src/shared/text-units.mjs shownText: no byte-order mark, every
// line ending "\n"), so that every place it gives (`from`, `to`) is a place of the editor's text and its lines and columns are the
// editor's (1-based, a column in UTF-16 units). The `yaml` package reads it in three steps, each watched:
//   - the lexer and the parser (its CST), lexeme by lexeme, the budget counted as they go, each count a count of the text, never
//     of the clock (the same text is always within it or always past it, MF-8's review): the nodes (an estimate: scalars,
//     aliases, flow collections, and an indicator `-`, `?` or `:` that holds nothing written after it, an empty node or a block
//     collection), the lexemes (what the CST holds), the documents, how deep the collections nest (the parser's stack, each
//     collection a level but a block collection nested at no greater indent than the one it is in, which is no nesting of the
//     text's: the parser stacks one so when it recovers from an indent written wrong, a level per wrong line), the directives
//     (each line, and the lines of a block for each document after it: the package copies a stream's %TAG handles into each,
//     MF-8's recheck), the parser's stack
//     however it came so deep (`nesting`: kept well below the composer's own recursion, which past it ran out of stack, its
//     problems then different from one reading of the same text to the next), the errors the
//     parser found at the top (a stray `]` or `}` each: past `errors` the rest is not read, those found are the problems, "at
//     least" so many, `least`). Past any other part it stops there (`over`): nothing more is built, no outline and no problem
//     said, the text not checked (`checked` false; the page shows the text alone, D3). It yields to the event loop every
//     YIELD_EVERY lexemes (the server answers other requests meanwhile); the clock (`ms`) is a wide safety net only;
//   - the composer (the documents' nodes, with their places), with no stack trace taken for each error or warning it makes (the
//     package makes an Error of each: ten times the time of the rest), which never expands an alias (an Alias node names its
//     anchor: the outline shows `*name`, never what it stands for; toJS() is never called, so an alias bomb is the few nodes it is
//     written as) and is told not to look for keys written twice (`uniqueKeys: false`: the package's check compares each key with
//     every key before it, seconds for a map of 20,000 keys): this module finds them itself, a Set a map (DUPLICATE_KEY, as the
//     package says). Its words for a collection nested past its stack (RESOURCE_EXHAUSTION) are kept, though `nesting` keeps any
//     text from coming near it;
//   - the walk of the nodes (by a stack, no recursion: a complex key's nodes too, never listed), which counts them and their depth
//     exactly, lists the rows and finds an alias of no anchor before it (ALIAS_UNDEFINED, the outline's own code). Past the nodes
//     or the depth here the walk goes on without the rows (`over` "nodes" or "depth", `checked` true: the problems are all found).
// The outline is a flat list in document order, each row { depth, kind ("doc": a document of several; "key": a key of a map;
// "item": an item of a sequence), label (a key's text; "" for an item), value (a scalar's text, or a map item's first "key: value",
// cut), anchor (&name), alias (*name), container ("map", "seq" or null), from, line }. The problems are the package's errors and
// warnings and the keys written twice: { severity ("error", "warning"), code (the package's: BAD_INDENT, TAB_AS_INDENT…), kind
// (what its words are said by: the code, or FLOW_UNCLOSED for a flow collection left open, its place the `[` or `{`), message
// (its English, one line cut to MESSAGE_MOST), from, to, line, column }, at most PROBLEMS_MOST (the errors first, by their
// places), `errors` and `warnings` how many there are in all. Pure but for the clock and the yield.

/**
 * The budget of an outline (D3 of the stages: a YAML that edits has its outline, the nodes and the depth bounding it; its bytes
 * those a YAML edits up to, 20 MB since the size tiers of 2026-12-12, which measured a 20 MB file of long records outlined in
 * 273 ms and one of dense short records stopped at the nodes in 340 ms: what bounds an outline is its nodes, its lexemes, its
 * depth, its clock and the worker's heap, never its size alone; past any of them the outline alone is closed, 大纲太大, the text
 * edited as ever). `directives`:
 * the directive lines and the copies of them the documents make (above; 50,000 copies about 15 ms and a few MB). `nesting`: the
 * parser's stack however it came so deep (an indent written wrong on a line nests a level as the package recovers): the composer
 * recurses a level each, and past about 850 levels (less as the stack it is called from is deeper, more once the engine has
 * compiled it) it runs out of stack, which made the same text's problems differ from one reading to the next (MF-8's review:
 * 2,000 errors, then 1,867): never let near it.
 */
export const YAML_BUDGET = Object.freeze({ bytes: TEXT_EDIT_LIMIT, nodes: 50_000, depth: 100, nesting: 400, lexemes: 400_000, documents: 1_000, directives: 50_000, errors: 1_000, ms: 10_000 });
/**
 * `gallery check`'s budget (no event loop to keep, no outline): what keeps its stack and its memory, no clock. The depth and the
 * nesting below the package's own stack (above), the nodes those of a 2 MB file of records (about 200,000: a larger file of
 * dense records is past them, said so, its syntax not checked); the directives (below) about a second and 100 MB. Its bytes those
 * a YAML edits up to (20 MB), as the page's.
 */
export const YAML_CHECK_BUDGET = Object.freeze({ bytes: TEXT_EDIT_LIMIT, nodes: 300_000, depth: 300, nesting: 400, lexemes: Infinity, documents: 20_000, directives: 1_000_000, errors: 1_000, ms: Infinity });
/** The lexemes between two yields to the event loop. */
export const YIELD_EVERY = 2048;
export const PROBLEMS_MOST = 100;
/** A problem's words (the package's English) cut to this many UTF-16 units, "…" after (MF-8's recheck: a line of 300,000 said whole). */
export const MESSAGE_MOST = 200;
const LABEL_MOST = 80;
const VALUE_MOST = 60;

// How many times this module was loaded and how many outlines it made (above): one counter for the whole process.
const COUNTER = Symbol.for("gallery.yaml-outline");
globalThis[COUNTER] ??= { loads: 0, builds: 0 };
globalThis[COUNTER].loads++;
/** { loads, builds }: how many times this module was loaded in this process, how many outlines (or checks) it made. */
export const outlineCounter = () => ({ ...globalThis[COUNTER] });

const tick = () => new Promise((resolve) => setImmediate(resolve));
/** The UTF-8 length of `text`, counted no further than `most` + 1. */
function utf8Length(text, most = Infinity) {
  let bytes = 0;
  for (let at = 0; at < text.length && bytes <= most; at++) {
    const code = text.charCodeAt(at);
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code >= 0xd800 && code <= 0xdbff ? (at++, 4) : 3;
  }
  return bytes;
}
// A text cut to `most` UTF-16 units on one line (its runs of white space one space), never between a pair's halves.
function cut(text, most) {
  const one = String(text ?? "").replace(/\s+/g, " ").trim();
  if (one.length <= most) return one;
  const end = (one.charCodeAt(most - 1) & 0xfc00) === 0xd800 ? most - 1 : most;
  return `${one.slice(0, end)}…`;
}
// The line (1-based) of place `at` of a text whose lines start at `starts`, and its column (1-based, UTF-16 units).
function placeOf(starts, at) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= at) low = middle;
    else high = middle - 1;
  }
  return { line: low + 1, column: at - starts[low] + 1 };
}
const linesOf = (text) => {
  const starts = [0];
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) starts.push(at + 1);
  return starts;
};

// A key or a scalar's text as the outline shows it; null for none.
function textOf(node) {
  if (node == null) return null;
  if (isScalar(node)) return node.source ?? (node.value === null ? "" : String(node.value));
  if (isAlias(node)) return `*${node.source}`;
  if (isMap(node)) return "{…}";
  if (isSeq(node)) return "[…]";
  return null;
}
// The key of a map's pair as the duplicate check compares it (the package's own rule: two scalars of the same value), or null.
function keyOf(node) {
  if (!isScalar(node)) return null;
  const value = node.value;
  if (value === null) return "null";
  if (typeof value === "number" && Number.isNaN(value)) return null; // NaN is no value equal to itself
  if (["string", "number", "boolean", "bigint"].includes(typeof value)) return `${typeof value}:${String(value)}`;
  return null;
}

// What a lexeme is to the nodes' estimate (above): "node" (a scalar's mark, a quoted scalar, an alias, a flow collection's start:
// a node of its own), "skip" (white space, a line break, a comment, an anchor or a tag, a block scalar's header: what stands
// between an indicator and its node) or "else" (an indicator, a comma, a flow collection's end, a document's start or end).
function lexemeKind(lexeme) {
  const first = lexeme.charCodeAt(0);
  if (first === 0x1f || first === 0x22 || first === 0x27 || first === 0x2a || lexeme === "{" || lexeme === "[") return "node";
  if (first === 0x20 || first === 0x09 || first === 0x0a || first === 0x0d || first === 0x23 || first === 0x26 || first === 0x21 || first === 0x7c || first === 0x3e) return "skip";
  return "else";
}
const INDICATOR = new Set(["-", "?", ":"]);

// How deep the parser's stack nests as the text does (above): each flow collection a level, each block collection a level unless
// it stands in a block collection at no greater indent (a block sequence in a map at the map's own indent, `a:\n- b`, nests as
// written). Kept a level at a time for the stack's entries (the parser changes its stack at the top only), so that each call
// reads only what changed.
function depthKeeper() {
  const tokens = [];
  const depths = [];
  const blocks = []; // the innermost block collection at or below each entry
  return (stack) => {
    let same = Math.min(stack.length, tokens.length);
    while (same > 0 && stack[same - 1] !== tokens[same - 1]) same--;
    tokens.length = depths.length = blocks.length = same;
    for (let at = same; at < stack.length; at++) {
      const token = stack[at];
      let depth = at ? depths[at - 1] : 0;
      let block = at ? blocks[at - 1] : null;
      if (token.type === "flow-collection") depth++;
      else if (token.type === "block-map" || token.type === "block-seq") {
        const inside = typeof token.indent === "number" && block && typeof block.indent === "number";
        const recovered = inside && (token.indent < block.indent || (token.indent === block.indent && !(token.type === "block-seq" && block.type === "block-map")));
        if (!recovered) depth++;
        block = token;
      }
      tokens.push(token);
      depths.push(depth);
      blocks.push(block);
    }
    return stack.length ? depths[stack.length - 1] : 0;
  };
}

// The words a problem is said by: its code, but a flow collection left open (the package's BAD_INDENT or MISSING_CHAR "Flow
// sequence … end with a ]") is said as that.
const FLOW_OPEN = /^Flow (?:sequence|map)\b.*end with an? [\]}]/;
const kindOf = (code, message) => ((code === "BAD_INDENT" || code === "MISSING_CHAR") && FLOW_OPEN.test(message) ? "FLOW_UNCLOSED" : code);
// A problem's words: the first line of the package's, cut to MESSAGE_MOST (never between a pair's halves) with "…" (MF-8's
// recheck: a block scalar's header written on a line of 300,000 characters was said whole, by `gallery check` on one line and in
// the page's answer). The rest of a long one never read.
function messageOf(text) {
  let line = String(text ?? "");
  const end = line.indexOf("\n");
  if (end !== -1) line = line.slice(0, end);
  if (line.length > MESSAGE_MOST * 2) line = line.slice(0, MESSAGE_MOST * 2);
  line = line.replace(/ at line \d+, column \d+:?$/, "");
  if (line.length <= MESSAGE_MOST) return line;
  const cutAt = (line.charCodeAt(MESSAGE_MOST - 1) & 0xfc00) === 0xd800 ? MESSAGE_MOST - 1 : MESSAGE_MOST;
  return `${line.slice(0, cutAt)}…`;
}
const decoded = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
// A tag the package could not resolve (its warning TAG_RESOLVE_FAILED) in document `doc`, at `pos` of `source`: null when it is a
// tag of the file's own (it resolves to `!…`: !Ref, !Sub, a %TAG handle whose prefix is `!…`: no problem; only one of YAML's,
// !!int x, or of a URI prefix is said), else the warning to say, "Unresolved tag: <the tag as it resolves>", its prefix cut.
// Worked out of the tag as written and its document's handles (the package's own rule: Directives.tagName), never of the
// package's words, which hold the whole %TAG prefix, once more in each node's warning (MF-8's recheck: a prefix of 100,000
// characters used a hundred times made an answer of 10 MB, its reading hundreds of MB more).
function unresolvedTag(warning, doc, source) {
  const [start = 0, end = start] = Array.isArray(warning.pos) ? warning.pos : [0, 0];
  const from = Math.max(0, Math.min(start, source.length));
  const written = source.slice(from, Math.max(from, Math.min(end, source.length)));
  let name = written;
  if (written.startsWith("!<")) name = written.slice(2, written.endsWith(">") ? -1 : undefined);
  else {
    const last = written.lastIndexOf("!");
    const prefix = last === -1 ? undefined : doc.directives?.tags?.[written.slice(0, last + 1)];
    if (typeof prefix === "string" && prefix) name = prefix.length > MESSAGE_MOST ? prefix.slice(0, MESSAGE_MOST + 1) : `${prefix}${decoded(written.slice(last + 1))}`;
  }
  if (name.charCodeAt(0) === 0x21 && name.charCodeAt(1) !== 0x21) return null;
  return { code: "TAG_RESOLVE_FAILED", message: `Unresolved tag: ${name}`, pos: [start, end] };
}

/**
 * The outline and the problems of YAML text `text` (the file's own: a byte-order mark and its line endings read as the text surface
 * shows them), within `budget` (YAML_BUDGET): { over (null; "bytes", "nodes", "lexemes", "documents", "directives", "depth", "nesting",
 * "errors" or "time": past the budget), checked (whether its syntax was checked: true but past "bytes", "lexemes", "documents",
 * "directives", "time", the
 * nodes' estimate, the depth or the nesting before the composer), rows (the outline, above; null when over or not asked), problems (above, at
 * most PROBLEMS_MOST; [] when not checked), errors, warnings (how many in all), least (true: the reading stopped at `errors`, so
 * many at least), documents (how many) }. `rows` false: no rows listed (`gallery check`). `now()` the clock (ms), `yieldTo()` what
 * it awaits between slices.
 */
export async function yamlOutline(text, { budget = YAML_BUDGET, rows: listRows = true, now = () => performance.now(), yieldTo = tick } = {}) {
  globalThis[COUNTER].builds++;
  const over = (why) => ({ over: why, checked: false, rows: null, problems: [], errors: 0, warnings: 0, least: false, documents: 0 });
  const source = shownText(String(text ?? ""));
  if (source.length > budget.bytes || utf8Length(source, budget.bytes) > budget.bytes) return over("bytes");

  // ---------- the lexer and the parser, watched ----------
  let spent = 0;
  let started = now();
  const parser = new Parser();
  const tokens = [];
  const stray = []; // the parser's errors at the top, the first PROBLEMS_MOST
  let strays = 0;
  let nodes = 0;
  let lexemes = 0;
  let documents = 0;
  // The directives' cost (MF-8's recheck): the package keeps a stream's %TAG handles and copies them all into each document after
  // them (Directives.atDocument; YAML 1.1 keeps them for every later document, 1.2 for the first: counted as 1.1 for any), a
  // document's nodes no matter. 845 KB of 50,000 handles and 999 documents ran the composer out of memory, 335 KB held it 7 s, and
  // the clock is looked at only after it. So counted before it: each directive line, and for each document the directive lines
  // of the block before it (a line a handle at most: one named twice is copied once), a block ending at the first directive after a
  // document (the package then starts its handles again).
  let directives = 0;
  let block = 0; // the lines of the directives' block the documents copy
  let ended = false; // a document came since the block's last line
  let open = false; // an indicator read, its node not yet
  let scalar = false; // the lexeme after a scalar's mark (its text)
  const depthOf = depthKeeper();
  const took = (token) => {
    tokens.push(token);
    if (token.type === "document") {
      documents++;
      directives += block;
      ended = true;
    } else if (token.type === "directive") {
      if (ended) block = 0;
      ended = false;
      block++;
      directives++;
    } else if (token.type === "error") {
      strays++;
      if (stray.length < PROBLEMS_MOST) stray.push(token);
    }
  };
  for (const lexeme of new Lexer().lex(source)) {
    lexemes++;
    if (scalar) scalar = false;
    else {
      const kind = lexemeKind(lexeme);
      if (kind === "node") {
        nodes++;
        open = false;
        scalar = lexeme.charCodeAt(0) === 0x1f;
      } else if (kind === "else") {
        if (open) nodes++;
        open = INDICATOR.has(lexeme);
      }
    }
    for (const token of parser.next(lexeme)) took(token);
    if (nodes > budget.nodes) return over("nodes");
    if (lexemes > budget.lexemes) return over("lexemes");
    if (documents > budget.documents) return over("documents");
    if (directives > budget.directives) return over("directives");
    if (parser.stack.length > budget.depth && depthOf(parser.stack) > budget.depth) return over("depth");
    if (parser.stack.length > budget.nesting) return over("nesting");
    if (strays > budget.errors) break;
    if (lexemes % YIELD_EVERY === 0) {
      spent += now() - started;
      if (spent > budget.ms) return over("time");
      await yieldTo();
      started = now();
    }
  }
  const starts = linesOf(source);
  // Errors past the budget's: the composer never runs (each a few objects: a file of 400,000 stray brackets would stop the server
  // for seconds), the problems those the parser found at the top, so many at least.
  if (strays > budget.errors) {
    const problems = stray.map((token) => {
      const from = Math.max(0, Math.min(token.offset ?? 0, source.length));
      const to = Math.max(from, Math.min(from + (typeof token.source === "string" ? token.source.length : 1), source.length));
      const written = typeof token.source === "string" ? token.source.slice(0, MESSAGE_MOST) : "";
      const message = messageOf(written ? `${token.message}: ${JSON.stringify(written)}` : token.message ?? "");
      return { severity: "error", code: "UNEXPECTED_TOKEN", kind: "UNEXPECTED_TOKEN", message, from, to, ...placeOf(starts, from) };
    });
    return { over: "errors", checked: true, rows: null, problems, errors: strays, warnings: 0, least: true, documents };
  }
  if (nodes + (open ? 1 : 0) > budget.nodes) return over("nodes");
  for (const token of parser.end()) took(token);
  if (documents > budget.documents) return over("documents");
  if (directives > budget.directives) return over("directives");

  // ---------- the composer: the documents' nodes (no alias expanded, no key compared with every other, no stack trace) ----------
  const composer = new Composer({ uniqueKeys: false });
  const docs = [];
  const traces = Error.stackTraceLimit;
  Error.stackTraceLimit = 0;
  try {
    for (const token of tokens) docs.push(...composer.next(token));
    docs.push(...composer.end());
  } finally {
    Error.stackTraceLimit = traces;
  }
  tokens.length = 0;
  spent += now() - started;
  if (spent > budget.ms) return over("time");
  started = now();

  // ---------- the walk: the rows, the nodes and depth counted exactly, the keys written twice ----------
  let outlineOver = null;
  let listing = listRows;
  const lineOf = (at) => placeOf(starts, Math.max(0, Math.min(at, source.length))).line;
  const list = [];
  // The problems: the first PROBLEMS_MOST of each severity by their places (a list kept in order, each new one put in from its
  // end: they come nearly in order), and how many in all.
  const first = { error: [], warning: [] };
  const total = { error: 0, warning: 0 };
  const said = (severity, error) => {
    total[severity]++;
    const [start = 0, end = start] = Array.isArray(error.pos) ? error.pos : [0, 0];
    const from = Math.max(0, Math.min(start, source.length));
    const kept = first[severity];
    if (kept.length === PROBLEMS_MOST && kept[kept.length - 1].from <= from) return;
    let at = kept.length;
    while (at > 0 && kept[at - 1].from > from) at--;
    kept.splice(at, 0, { severity, error, from, end });
    if (kept.length > PROBLEMS_MOST) kept.pop();
  };
  for (const error of composer.streamInfo().errors) said("error", error);
  for (const doc of docs) {
    for (const error of doc.errors) said("error", error);
    // A tag of the file's own (!Ref, !Sub: CloudFormation's, an application's) is no problem: only one of YAML's (!!int x) is said
    // (its words of the tag, never the package's: unresolvedTag).
    for (const warning of doc.warnings) {
      if (warning.code !== "TAG_RESOLVE_FAILED") said("warning", warning);
      else {
        const unresolved = unresolvedTag(warning, doc, source);
        if (unresolved) said("warning", unresolved);
      }
    }
  }
  const several = docs.length > 1;
  let counted = 0;
  let walked = 0;
  // The anchors and the aliases, to find an alias of no anchor before it in its document (ALIAS_UNDEFINED: the package says
  // nothing of one till toJS(), which this module never calls).
  const anchored = new Map(); // "<document> <name>" -> the first place a node of that anchor starts
  const aliases = []; // [document, name, from, to]
  const flowEnds = new Map(); // where a flow collection's items end -> where its `[` or `{` is (a collection left open said there)
  // The stack holds the collections left to walk: [node, depth (the rows'), level (the collections', for the budget), listed
  // (its items are rows: none of a complex key's)], last first.
  for (const [index, doc] of docs.entries()) {
    const top = doc.contents;
    if (several && listing) list.push({ depth: 0, kind: "doc", label: String(index + 1), value: null, anchor: null, alias: null, container: isMap(top) ? "map" : isSeq(top) ? "seq" : null, from: doc.range?.[0] ?? 0, line: lineOf(doc.range?.[0] ?? 0) });
    const stack = [];
    let later = stack;
    // A node met: its anchor or its alias noted, a collection put on the stack, any other counted.
    const met = (node, depth, level, listed) => {
      if (node == null) return;
      if (node.anchor) {
        const at = node.range?.[0] ?? 0;
        const name = `${index} ${node.anchor}`;
        const was = anchored.get(name);
        if (was === undefined || at < was) anchored.set(name, at);
      }
      if (isAlias(node)) aliases.push([index, node.source, node.range?.[0] ?? 0, node.range?.[1] ?? node.range?.[0] ?? 0]);
      if (isMap(node) || isSeq(node)) later.push([node, depth, level, listed]);
      else if (++counted > budget.nodes && listing) {
        listing = false;
        outlineOver ??= "nodes";
      }
    };
    met(top, several ? 1 : 0, 1, true);
    while (stack.length) {
      const [node, depth, level, listed] = stack.pop();
      if (++walked % 4096 === 0) {
        spent += now() - started;
        if (spent > budget.ms) return over("time");
        await yieldTo();
        started = now();
      }
      counted++;
      if (node.flow && Array.isArray(node.range)) flowEnds.set(node.range[1], node.range[0]);
      if (listing && level > budget.depth) {
        listing = false;
        outlineOver ??= "depth";
      }
      if (listing && counted > budget.nodes) {
        listing = false;
        outlineOver ??= "nodes";
      }
      const rowing = listing && listed;
      later = [];
      if (isMap(node)) {
        const seen = new Map();
        for (const pair of node.items) {
          if (!isPair(pair)) continue;
          const { key, value } = pair;
          const same = keyOf(key);
          if (same !== null) {
            if (seen.has(same)) said("error", { code: "DUPLICATE_KEY", message: "Map keys must be unique", pos: [key.range?.[0] ?? 0, key.range?.[1] ?? key.range?.[0] ?? 0] });
            else seen.set(same, true);
          }
          // A key that is a collection (a complex key) is walked as any (its nodes counted, its depth, its keys written twice),
          // never listed: its row says {…} or […].
          met(key, depth + 1, level + 1, false);
          met(value, depth + 1, level + 1, listed);
          if (!rowing) continue;
          const from = key?.range?.[0] ?? value?.range?.[0] ?? node.range?.[0] ?? 0;
          list.push({
            depth, kind: "key", label: cut(textOf(key) ?? "", LABEL_MOST),
            value: isScalar(value) ? cut(textOf(value), VALUE_MOST) : null,
            anchor: value?.anchor ?? key?.anchor ?? null, alias: isAlias(value) ? value.source : null,
            container: isMap(value) ? "map" : isSeq(value) ? "seq" : null, from, line: lineOf(from),
          });
        }
      } else {
        for (const item of node.items) {
          met(item, depth + 1, level + 1, listed);
          if (!rowing) continue;
          const from = item?.range?.[0] ?? node.range?.[0] ?? 0;
          // An item that is a map: its first pair said beside its mark ("name: Checkout"), as a list of steps reads.
          let value = isScalar(item) ? cut(textOf(item), VALUE_MOST) : null;
          if (isMap(item)) {
            const pair = item.items.find(isPair);
            if (pair) value = cut(isScalar(pair.value) ? `${textOf(pair.key) ?? ""}: ${textOf(pair.value)}` : textOf(pair.key) ?? "", VALUE_MOST);
          }
          list.push({ depth, kind: "item", label: "", value, anchor: item?.anchor ?? null, alias: isAlias(item) ? item.source : null, container: isMap(item) ? "map" : isSeq(item) ? "seq" : null, from, line: lineOf(from) });
        }
      }
      for (let at = later.length - 1; at >= 0; at--) stack.push(later[at]);
      later = stack;
    }
  }
  for (const [index, name, from, to] of aliases) {
    if (anchored.get(`${index} ${name}`) < from) continue;
    said("error", { code: "ALIAS_UNDEFINED", message: `Unresolved alias: *${name}`, pos: [from, to] });
  }
  // The problems in the text's order: the errors first (every error said before a warning), then warnings while there is room.
  const chosen = [...first.error, ...first.warning.slice(0, Math.max(0, PROBLEMS_MOST - first.error.length))]
    .sort((a, b) => a.from - b.from || (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1));
  const problems = chosen.map(({ severity, error, from: start, end }) => {
    const code = String(error.code ?? "UNEXPECTED_TOKEN");
    const message = messageOf(error.message);
    const kind = kindOf(code, message);
    // A flow collection left open: said at its `[` or `{` (the package's place is where its items end, the line after).
    const opened = kind === "FLOW_UNCLOSED" ? flowEnds.get(start) : undefined;
    const from = opened ?? start;
    const to = opened === undefined ? Math.max(from, Math.min(end, source.length)) : Math.min(from + 1, source.length);
    return { severity, code, kind, message, from, to, ...placeOf(starts, from) };
  });
  // The rows in document order (a later map's rows were pushed after the row of its key: put each child list right after its parent).
  return { over: outlineOver, checked: true, rows: listing ? orderRows(list) : null, problems, errors: total.error, warnings: total.warning, least: false, documents: docs.length };
}

// The walk lists a collection's rows when it pops it, after the rows of its siblings were listed: the rows put back in the order
// of the text (by `from`; a key's row before the rows of its value, which start at or after it).
function orderRows(rows) {
  return rows
    .map((row, index) => [row, index])
    .sort(([a, ai], [b, bi]) => a.from - b.from || a.depth - b.depth || ai - bi)
    .map(([row]) => row);
}
