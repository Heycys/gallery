import { isTitle, lineDiff, linkModel } from "../../shared/front-matter.mjs";
import { frontLines, readFrontMatter, tomlData } from "./front-matter.mjs";
import { clone, frontData, sameData, writeProperty } from "./front-matter-write.mjs";
import { fileOf, hashText, lineEnding, parseMarkdown } from "./parse.mjs";

// A change of the property table written into a Markdown file (docs/folders.md "The properties"; the plan's 3.6): the
// file's front matter found as the page saw it (the hash of its source, fences and all: "" for a file with none), the
// change written into its lines alone (front-matter-write.mjs), then checked: the file read again has a front matter of
// the same kind in the same place whose source is the one written, everything after it byte for byte as it was, the
// front matter understood still, and the data it reads as what the change says of the data it read as before. A file
// with no front matter gets one at its start for the first property (YAML, "---"). A step of the page's undo (stage P2f:
// `restore`) puts back a front matter's source the page was answered before, three ways against what the file holds now
// (restoreFront). Pure.

const frontOf = (tree) => (tree.children[0]?.type === "yaml" || tree.children[0]?.type === "toml" ? tree.children[0] : null);

/** The model of a Markdown file's front matter (`file`: its text, its BOM and all), linked; null for a file with none. */
export function frontMatterOf(file) {
  const { md, tree } = parseMarkdown(file);
  const front = frontOf(tree);
  if (!front) return null;
  const source = md.slice(front.position.start.offset, front.position.end.offset);
  return linkModel(readFrontMatter(front.type, frontLines(source).innerText(), hashText(source)));
}

/**
 * One change of the property table (`op`: front-matter-write.mjs writeProperty's, and `hash`, the hash of the front
 * matter's source the page saw) written into Markdown file `file`. Returns { file (the new text; the same when nothing
 * changed), model (the new front matter's, linked), change: { from, delta } (its lines that moved), made ({ line, col }
 * of the row an insert made), delta (how many characters the text after the front matter moved by), front: { before,
 * after } (the front matter's source before the change and after it, fences and all, "" for none: what an undo of it puts
 * back, `restore`) } or { refused }: changed (the front matter is not the one the page saw), readonly, missing, duplicate,
 * empty, referenced, op, verify (the text written would not read as the change says: nothing written), clash (an undo
 * whose lines someone else changed since). `trusted`: the edit service's own replay of a change on a review's baseline,
 * whatever its front matter's hash (a restore, three ways: restoreFront).
 */
export function editProperties(file, op, { trusted = false } = {}) {
  const parsed = parseMarkdown(file);
  const { md, tree } = parsed;
  const front = frontOf(tree);
  const source = front ? md.slice(front.position.start.offset, front.position.end.offset) : "";
  const hash = front ? hashText(source) : "";
  if (op?.op === "restore") return restoreFront(file, parsed, front, source, hash, op, trusted);
  if (typeof op?.hash !== "string" || op.hash !== hash) return { refused: "changed" };
  // A file with none: only the first property, written at the file's start.
  if (!front && !(op.op === "insert" && op.where === "end")) return { refused: "missing" };
  const kind = front ? front.type : "yaml";
  const start = front ? front.position.start.offset : 0;
  const end = front ? front.position.end.offset : 0;
  const eol = front ? lineEnding(source) : parsed.eol;
  const original = front ? source : `---${eol}---`;
  const lines = frontLines(original, eol);
  const count = lines.inner.length;
  const before = lines.innerText();
  const model = linkModel(readFrontMatter(kind, before, hash));
  const result = writeProperty(kind, lines.inner, model, op);
  if (result.refused) return result;
  const written = lines.text();
  if (written === original) return { file, model, change: { from: result.from, delta: 0 }, made: result.made ?? null, delta: 0, front: { before: source, after: source } };
  // The last property deleted, nothing left between the fences (no key, no comment: blank lines at most): the front matter
  // goes with the line ending after it, as Obsidian takes it away (md-page-top, 2026-12-13: never a pair of empty fences left
  // in the file, nor an empty bar on the page). An undo puts it back (restoreFront: one where there is none, a line after it).
  if (op.op === "remove" && front && Array.from({ length: lines.inner.length }, (_, index) => lines.inner.at(index)).every((line) => !line.trim())) {
    const nextMd = md.slice(0, start) + md.slice(end).replace(/^(?:\r\n|\n|\r)/, "");
    const next = fileOf(nextMd, { bom: parsed.bom });
    const again = parseMarkdown(next);
    if (frontOf(again.tree) || again.md !== nextMd) return { refused: "verify" };
    const left = result.expect(clone(frontData(kind, before, () => tomlData(model))));
    if (!(left instanceof Map) || left.size !== 0) return { refused: "verify" };
    return { file: next, model: linkModel({ kind: "yaml", hash: "", locked: "", addAt: 0, rows: [] }), change: { from: result.from, delta: -count }, made: null, delta: next.length - file.length, front: { before: source, after: "" } };
  }
  const nextMd = front ? md.slice(0, start) + written + md.slice(end) : written + eol + md;
  const next = fileOf(nextMd, { bom: parsed.bom });
  // The check: the front matter where it was, of its kind, the source written; the rest of the file as it was.
  const again = parseMarkdown(next);
  const after = frontOf(again.tree);
  if (!after || after.type !== kind || after.position.start.offset !== start || again.md.slice(start, after.position.end.offset) !== written) return { refused: "verify" };
  if (again.md.slice(after.position.end.offset) !== (front ? md.slice(end) : eol + md) || again.md.slice(0, start) !== md.slice(0, start)) return { refused: "verify" };
  const inner = lines.innerText();
  const nextModel = linkModel(readFrontMatter(kind, inner, hashText(written)));
  if (nextModel.locked) return { refused: "verify" };
  const expected = result.expect(clone(frontData(kind, before, () => tomlData(model))));
  if (!sameData(expected, frontData(kind, inner, () => tomlData(nextModel)))) return { refused: "verify" };
  return { file: next, model: nextModel, change: { from: result.from, delta: lines.inner.length - count }, made: result.made ?? null, delta: next.length - file.length, front: { before: source, after: written } };
}

/**
 * The big title's words written into the front matter that gives it (`source`, fences and all, of `kind` "yaml" or
 * "toml"): its `title` key (render.mjs frontMatterTitle: shared isTitle, words on its line) changed as the property table
 * changes a value (front-matter-write.mjs: its quotes, a comment after it, every other line as it was; words YAML 1.1 reads
 * otherwise and control characters quoted), or, `text` null (its words all taken away), its lines taken out, the fences
 * staying. Checked as a change of the table is: the front matter read again understood, its data what the change says (an
 * anchor's value, a value another names, refused: `readonly`, `referenced`). Returns { source } or { refused }.
 */
export function writeTitle(kind, source, text) {
  const lines = frontLines(source, lineEnding(source));
  const before = lines.innerText();
  const model = linkModel(readFrontMatter(kind, before, hashText(source)));
  const node = model.top.members.find((row) => isTitle(row) && row.type === "text");
  if (!node) return { refused: "missing" };
  const result = writeProperty(kind, lines.inner, model, text === null ? { op: "remove", at: [node.line, node.col] } : { op: "text", at: [node.line, node.col], text });
  if (result.refused) return result;
  const after = lines.text();
  const inner = lines.innerText();
  const nextModel = linkModel(readFrontMatter(kind, inner, hashText(after)));
  if (nextModel.locked) return { refused: "verify" };
  const expected = result.expect(clone(frontData(kind, before, () => tomlData(model))));
  if (!sameData(expected, frontData(kind, inner, () => tomlData(nextModel)))) return { refused: "verify" };
  return { source: after };
}

// ---------------------------------------------------------------- an undo of the property table's (stage P2f)

const MOST = 256 * 1024; // the longest front matter's source a restore takes
const linesOf = (text) => text.match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$/g) ?? [];
const bare = (line) => line.replace(/(?:\r\n|\n|\r)$/, "");
const kindOf = (source) => (source.startsWith("+++") ? "toml" : "yaml");

/**
 * Three texts' lines merged (`base` the one both changed): what `mine` changed of it and what `theirs` did, both; null
 * when they changed the same lines, or put lines in at one place, or one put lines in where the other changed them
 * (no telling the order), unless `mineWins`: then what `theirs` changed there is dropped. The same change on both sides
 * is one. Lines compared without their endings, kept with them.
 */
export function mergeLines(base, mine, theirs, { mineWins = false } = {}) {
  const [b, m, t] = [linesOf(base), linesOf(mine), linesOf(theirs)];
  const ours = lineDiff(b.map(bare), m.map(bare));
  const others = lineDiff(b.map(bare), t.map(bare));
  if (!ours || !others) return null;
  // Each hunk with its lines as its side writes them (endings and all).
  const take = (diff, lines) => {
    let shift = 0;
    return diff.hunks.map((hunk) => {
      const at = hunk.start + shift;
      shift += hunk.lines.length - (hunk.end - hunk.start);
      return { start: hunk.start, end: hunk.end, lines: lines.slice(at, at + hunk.lines.length) };
    });
  };
  const same = (x, y) => x.start === y.start && x.end === y.end && x.lines.map(bare).join("\n") === y.lines.map(bare).join("\n");
  const touches = (x, y) => (x.start === x.end ? x.start >= y.start && x.start <= y.end : y.start === y.end ? y.start >= x.start && y.start <= x.end : x.start < y.end && y.start < x.end);
  const kept = take(ours, m);
  for (const hunk of take(others, t)) {
    if (kept.some((own) => same(own, hunk))) continue;
    if (kept.some((own) => touches(own, hunk))) {
      if (mineWins) continue;
      return null;
    }
    kept.push(hunk);
  }
  kept.sort((x, y) => x.start - y.start || x.end - y.end);
  const out = [...b];
  for (const hunk of [...kept].reverse()) out.splice(hunk.start, hunk.end - hunk.start, ...hunk.lines);
  // A line put last that had no ending, now before others: given the text's.
  const eol = lineEnding(theirs || mine || base);
  return out.map((line, index) => (index < out.length - 1 && !/[\r\n]$/.test(line) ? line + eol : line)).join("");
}

/**
 * A step of the page's undo of the property table (`op`: { op: "restore", hash (the front matter the page drew from),
 * from (the source the step left: what the file holds of it now, if no one changed it since), to (the source to put
 * back) }, sources fences and all, "" for none): `to` written where the front matter is when the file's is `from`;
 * else what `from` to `to` changes merged with what someone else changed since (mergeLines; their lines touched: `clash`,
 * or, `trusted` (a review's baseline taking the reader's change), the reader's lines there).
 * A front matter put back where the file has none goes at its start, as the first property's; none put back takes the
 * line ending after it with it. Checked as a change is: the front matter where it was, of the kind written, the text
 * after it byte for byte as it was, understood (a merge's read as a front matter the table can show whole).
 */
function restoreFront(file, parsed, front, source, hash, op, trusted) {
  const { md } = parsed;
  if (!trusted && (typeof op.hash !== "string" || op.hash !== hash)) return { refused: "changed" };
  if (typeof op.from !== "string" || typeof op.to !== "string" || op.from.length > MOST || op.to.length > MOST) return { refused: "op" };
  if ((op.to && !/^(?:---|\+\+\+)/.test(op.to)) || (op.from && !/^(?:---|\+\+\+)/.test(op.from))) return { refused: "op" };
  const merged = source === op.from ? op.to : mergeLines(op.from, op.to, source, { mineWins: trusted });
  if (merged === null) return { refused: "clash" };
  if (merged && !/^(?:---|\+\+\+)/.test(merged)) return { refused: "clash" };
  const kind = merged ? kindOf(merged) : null;
  const model = (text) => linkModel(text ? readFrontMatter(kindOf(text), frontLines(text).innerText(), hashText(text)) : { kind: "yaml", hash: "", locked: "", addAt: 0, rows: [] });
  const innerOf = (text) => (text ? text.split(/\r\n|\n|\r/).slice(1, -1) : []);
  const change = () => {
    const [x, y] = [innerOf(source), innerOf(merged)];
    let from = 0;
    while (from < x.length && from < y.length && x[from] === y[from]) from++;
    return { from, delta: y.length - x.length };
  };
  if (merged === source) return { file, model: model(source), change: { from: 0, delta: 0 }, made: null, delta: 0, front: { before: source, after: source } };
  const start = front ? front.position.start.offset : 0;
  const end = front ? front.position.end.offset : 0;
  const rest = front ? md.slice(end) : md;
  const eol = merged ? lineEnding(merged) : parsed.eol;
  // None put back: the front matter and the line ending after it go. One where there was none: at the start, a line after it.
  const after = front && !merged ? rest.replace(/^(?:\r\n|\n|\r)/, "") : !front && merged ? eol + rest : rest;
  const nextMd = md.slice(0, start) + merged + after;
  const next = fileOf(nextMd, { bom: parsed.bom });
  const again = parseMarkdown(next);
  const written = frontOf(again.tree);
  if (merged) {
    if (!written || written.type !== kind || written.position.start.offset !== start || again.md.slice(start, written.position.end.offset) !== merged) return { refused: "verify" };
    if (again.md.slice(written.position.end.offset) !== after || again.md.slice(0, start) !== md.slice(0, start)) return { refused: "verify" };
  } else if (written || again.md !== nextMd) return { refused: "verify" };
  const nextModel = model(merged);
  if (nextModel.locked && merged !== op.to) return { refused: "verify" };
  return { file: next, model: nextModel, change: change(), made: null, delta: next.length - file.length, front: { before: source, after: merged } };
}
