import { parseDocument } from "yaml";
import { nodeAt, placeOf, siblingsOf } from "../../shared/front-matter.mjs";
import { TOML_BARE, tomlString } from "./front-matter.mjs";

// The property table's changes written into the front matter (docs/folders.md "The properties"; the design's
// properties-spec.md, 第八节 "写回 front matter"): each one a replacement of the few characters it changes in the front
// matter's own lines, every other line, blank line, comment and line ending as it was. Kept quotes stay the same kind,
// a list keeps how it is written ([a, b] or a "- " line each), a new key takes the indentation of the keys beside it, a
// row deleted takes its lines with it; a key or item that shares its line with a "- " hands the "- " over. Each change
// also says what it does to the data the front matter reads as (`expect`), which properties.mjs holds the new text to.
// Pure.

const splice = (line, from, to, text) => line.slice(0, from) + text + line.slice(to);
const hex = (ch, width) => ch.charCodeAt(0).toString(16).toUpperCase().padStart(width, "0");

// What a YAML value never holds as it is: a C0 control but tab and the line endings, DEL, a C1 control, U+FFFE, U+FFFF and
// half a surrogate pair (YAML's printable set; js-yaml, which gray-matter and so most static site generators read with,
// refuses the whole stream over one), and NEL, U+2028, U+2029 (line breaks to YAML 1.1). In double quotes, escaped; no plain
// or single-quoted value and no block holds one. TOML's basic strings escape a C0 control but tab and DEL; its literal ones
// hold none.
const YAML_RAW_NOT = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\u2028\u2029\uFFFE\uFFFF]|\p{Cs}/u;
const TOML_RAW_NOT = /[\x00-\x08\x0A-\x1F\x7F]/;
const YAML_ESCAPE = { "\0": "\\0", "\x07": "\\a", "\b": "\\b", "\n": "\\n", "\v": "\\v", "\f": "\\f", "\r": "\\r", "\x1b": "\\e", "\x85": "\\N", "\u2028": "\\L", "\u2029": "\\P" };
const TOML_ESCAPE = { "\b": "\\b", "\n": "\\n", "\f": "\\f", "\r": "\\r" };
// A double-quoted string of YAML (`kind` "yaml") or TOML's basic one: \ and " escaped, and each character above.
const dq = (text, kind = "yaml") => {
  const quoted = text.replace(/[\\"]/g, (ch) => `\\${ch}`);
  if (kind === "toml") return `"${quoted.replace(/[\x00-\x08\x0A-\x1F\x7F]/g, (ch) => TOML_ESCAPE[ch] ?? `\\u${hex(ch, 4)}`)}"`;
  return `"${quoted.replace(/[\x00-\x08\x0A-\x1F\x7F-\x9F\u2028\u2029\uFFFE\uFFFF]|\p{Cs}/gu, (ch) => YAML_ESCAPE[ch] ?? (ch.charCodeAt(0) <= 0xff ? `\\x${hex(ch, 2)}` : `\\u${hex(ch, 4)}`))}"`;
};

// Whether `text` can stand in YAML as it is typed and read back the same (a list typed as [a, b] becomes one).
export function yamlPlain(text) {
  if (!text || text !== text.trim() || /[\r\n]/.test(text) || YAML_RAW_NOT.test(text)) return false;
  if (/^\[[^[\]{}]*\]$/.test(text)) return true;
  if (/^[[\]{}#&*!|>'"%@`,]/.test(text) || /^[-?:](\s|$)/.test(text)) return false;
  return !/:(\s|$)|\s#/.test(text);
}

// ---------------------------------------------------------------- YAML 1.2 and 1.1 alike

// What a token written alone reads as by YAML 1.2's core schema (the yaml package's, Gallery's reading; Obsidian's, Hugo's)
// and by 1.1's (Jekyll's Psych, PyYAML: yes, on, y booleans, 0123 octal, 1_000 and 1:20 numbers, 2026-12-13 a date):
// [core, older], NEVER where either reads none.
function readings(token) {
  const read = (version) => {
    const doc = parseDocument(token, version ? { version } : {});
    return doc.errors.length ? NEVER : doc.toJS();
  };
  return [read(null), read("1.1")];
}
const kindOf = (value) => (value === null ? "null" : value instanceof Date ? "date" : Array.isArray(value) ? "list" : typeof value);
const sameValue = (a, b) => kindOf(a) === kindOf(b) && (Array.isArray(a) ? a.length === b.length && a.every((each, index) => sameValue(each, b[index])) : kindOf(a) === "object" ? false : Object.is(a, b));
/**
 * Whether `text` written bare reads alike by YAML 1.2 and 1.1 (a word, a number, true: the same value either way), or,
 * `like` the bare token it takes the place of (a value's, a list's last item), reads as its kinds did in each (a date for a
 * date, yes for 1.1's yes: the author's own way kept), a value of one kind in both the same value in both (`0123` for a
 * number is 123 to one and 83 to the other: quoted); never a null, which a reader's words are not (`~`, `null`: the
 * value cleared is an empty one).
 */
function bareReads(text, like = null) {
  const [core, older] = readings(text);
  if (core === NEVER || older === NEVER || core === null) return false;
  if (sameValue(core, older)) return true;
  if (typeof like !== "string" || !like) return false;
  const [wasCore, wasOlder] = readings(like);
  if (kindOf(core) === kindOf(older)) return false;
  return wasCore !== NEVER && wasOlder !== NEVER && wasCore !== null && kindOf(core) === kindOf(wasCore) && kindOf(older) === kindOf(wasOlder);
}

// A value as the file writes it: in the quotes it had, else as typed, quoted only where it would read otherwise (by YAML 1.2
// or 1.1: bareReads), in double quotes where it holds what no other way of writing it holds (YAML_RAW_NOT).
function formatValue(kind, text, prop = null) {
  if (kind === "toml") {
    const quoted = prop?.quote && prop.type !== "empty" ? prop.quote : "";
    if (quoted === "'" && !/['\r\n]/.test(text) && !TOML_RAW_NOT.test(text)) return `'${text}'`;
    if (!quoted && TOML_BARE.test(text)) return text;
    return dq(text, kind);
  }
  const keep = prop?.quote ?? "";
  const raw = !YAML_RAW_NOT.test(text);
  if (keep === "'" && raw) return `'${text.replaceAll("'", "''")}'`;
  if (keep === '"' || !raw) return dq(text);
  if (!yamlPlain(text)) return dq(text);
  if (bareReads(text, prop?.type === "text" ? prop.token : null)) return text;
  // A list typed as [a, b] whose items one of the two reads otherwise ([yes, no]): those items quoted, the list a list.
  const items = /^\[[^[\]{}'"]*\]$/.test(text) ? text.slice(1, -1).split(",").map((item) => item.trim()) : null;
  if (items && items.every(Boolean)) {
    const list = `[${items.map((item) => (yamlPlain(item) && bareReads(item) ? item : dq(item))).join(", ")}]`;
    if (bareReads(list)) return list;
  }
  return dq(text);
}
// A list's new item: in the quotes of the item it follows, else as typed (in [a, b] no comma or bracket bare; read alike by
// YAML 1.2 and 1.1, or as the bare item it follows reads: bareReads).
function formatItem(kind, text, form, like, likeRaw = null) {
  if (kind === "toml") return like === "'" && !text.includes("'") && !TOML_RAW_NOT.test(text) ? `'${text}'` : !like && TOML_BARE.test(text) ? text : dq(text, kind);
  const raw = !YAML_RAW_NOT.test(text);
  if (like === "'" && raw) return `'${text.replaceAll("'", "''")}'`;
  if (like === '"' || !raw) return dq(text);
  return yamlPlain(text) && !text.startsWith("[") && (form !== "flow" || !/[,[\]{}]/.test(text)) && bareReads(text, like ? null : likeRaw) ? text : dq(text);
}
// A key: in the quotes it had, else as typed, quoted where it would read otherwise (as words, by YAML 1.2 and 1.1 alike: a
// key `yes`, `123` or `null` is no key of those words to either).
function formatKey(kind, name, quote = "") {
  if (kind === "toml") return quote === "'" && !name.includes("'") && !TOML_RAW_NOT.test(name) ? `'${name}'` : quote === '"' || !/^[A-Za-z0-9_-]+$/.test(name) ? dq(name, kind) : name;
  const raw = !YAML_RAW_NOT.test(name);
  if (quote === "'" && raw) return `'${name.replaceAll("'", "''")}'`;
  if (quote === '"' || !raw) return dq(name);
  return /^[^\s[\]{}#&*!|>'"%@`,?-][^:#]*$/.test(name) && name === name.trim() && readings(name).every((value) => value === name) ? name : dq(name);
}

// ---------------------------------------------------------------- the data a value written reads as

const NEVER = Symbol("never"); // a value the check can never be satisfied by (a token that does not read)
const LOOSE = Symbol("loose"); // in what a change expects: a value checked by a test of its own

/** What a token written alone reads as: YAML's, or TOML's scalar. */
export function tokenValue(kind, token, flow = false) {
  if (kind === "toml") {
    if (token === "") return "";
    if (/^["']/.test(token)) return tomlString(token);
    if (token === "true" || token === "false") return token === "true";
    if (/^[+-]?\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?$/.test(token) && !/^\d{4}-/.test(token)) return Number(token.replace(/_/g, ""));
    return token;
  }
  const doc = parseDocument(flow ? `[${token}]` : token);
  if (doc.errors.length) return NEVER;
  const value = doc.toJS({ mapAsMap: true });
  return flow ? value?.[0] : value;
}

const clone = (value) => (value instanceof Map ? new Map([...value].map(([key, inner]) => [key, clone(inner)])) : Array.isArray(value) ? value.map(clone) : value);
const at = (data, path) => path.reduce((inner, key) => (inner instanceof Map ? inner.get(key) : Array.isArray(inner) ? inner[key] : undefined), data);
function setAt(data, path, value) {
  if (path.length === 0) return value;
  const parent = at(data, path.slice(0, -1));
  if (parent instanceof Map) parent.set(path.at(-1), value);
  else if (Array.isArray(parent)) parent[path.at(-1)] = value;
  return data;
}
function deleteAt(data, path) {
  const parent = at(data, path.slice(0, -1));
  if (parent instanceof Map) parent.delete(path.at(-1));
  else if (Array.isArray(parent)) parent.splice(path.at(-1), 1);
  return data;
}
function renameAt(data, path, key) {
  const parent = at(data, path.slice(0, -1));
  if (!(parent instanceof Map)) return data;
  const entries = [...parent].map(([name, value]) => (Object.is(name, path.at(-1)) ? [key, value] : [name, value]));
  parent.clear();
  for (const [name, value] of entries) parent.set(name, value);
  return data;
}
function insertAt(data, path, index, key, value) {
  const box = path.length ? at(data, path) : data;
  if (Array.isArray(box)) box.splice(index, 0, value);
  else if (box instanceof Map) {
    const entries = [...box];
    entries.splice(index, 0, [key, value]);
    box.clear();
    for (const [name, inner] of entries) box.set(name, inner);
  }
  return data;
}

/** Whether `actual` is the data `expected` says (Maps in order, arrays, scalars; a LOOSE value by its own test). */
export function sameData(expected, actual) {
  if (expected && typeof expected === "object" && expected[LOOSE]) return expected[LOOSE](actual);
  if (expected === NEVER || actual === NEVER) return false;
  if (expected instanceof Map) {
    if (!(actual instanceof Map) || actual.size !== expected.size) return false;
    const theirs = [...actual];
    return [...expected].every(([key, value], index) => Object.is(key, theirs[index][0]) && sameData(value, theirs[index][1]));
  }
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length && expected.every((value, index) => sameData(value, actual[index]));
  return Object.is(expected, actual);
}

/** The data a front matter's text reads as (Maps in order): YAML's by the `yaml` package, TOML's by its model (tomlData). */
export function frontData(kind, inner, tomlData) {
  if (kind === "toml") return tomlData();
  const doc = parseDocument(inner);
  if (doc.errors.length) return NEVER;
  const value = doc.toJS({ mapAsMap: true });
  return value === null ? new Map() : value;
}

// ---------------------------------------------------------------- the changes

// Whether a node stands in an anchor's value (what it holds changes what refers to it, which looks untouched).
const inAnchor = (node) => {
  for (let owner = node.container?.owner; owner; owner = owner.container?.owner) if (owner.anchor) return true;
  return false;
};
// Whether a node holds an anchor another value names.
const holdsReferenced = (node) => Boolean(node.referenced) || (node.children ?? []).some(holdsReferenced);

/**
 * One change of the property table written into `lines` (the front matter's own lines: { at(i), set(i, text),
 * splice(i, count, ...texts), length }) by `model` (linked: src/shared/front-matter.mjs), the model of those lines.
 * `op`: { op: "text", at: [line, col], text } | { op: "bool", at, on } | { op: "rename", at, name } |
 * { op: "tag-add", at, text } | { op: "tag-remove", at, index } | { op: "remove", at } |
 * { op: "insert", where: "end" | "above" | "below" | "item", at, key, value }.
 * Returns { from, made?, expect(data) } (`from`: the first line whose lines moved; `made`: { line, col } of the row an
 * insert made; `expect`: the data the text reads as now, from the data it read as) or { refused: reason } (missing,
 * readonly, duplicate, empty, referenced, op), nothing changed.
 */
export function writeProperty(kind, lines, model, op) {
  const toml = kind === "toml";
  const node = Array.isArray(op?.at) ? nodeAt(model, op.at[0], op.at[1]) : null;
  const refused = (reason) => ({ refused: reason });
  if (model.locked) return refused("readonly");
  if (op?.op !== "insert" || op.where !== "end") {
    if (!node) return refused("missing");
    if (inAnchor(node)) return refused("readonly");
  }
  const value = (text) => tokenValue(kind, text);
  // Half a surrogate pair, which no file's UTF-8 holds (written, it would read back U+FFFD): never written.
  if ([op.text, op.name, op.key, op.value].some((each) => typeof each === "string" && /\p{Cs}/u.test(each))) return refused("verify");
  switch (op.op) {
    case "text": {
      if (typeof op.text !== "string" || node.readonly || !["text", "empty"].includes(node.type) || !["inline", "none", "block", "multi"].includes(node.form)) return refused("readonly");
      const text = node.multiline ? op.text.replace(/\r\n?/g, "\n").replace(/\n+$/, "") : op.text.replace(/\s*[\r\n]+\s*/g, " ").trim();
      const line = lines.at(node.line);
      let token = null;
      if (node.form === "block") {
        // A block holds its lines as they are: no escape for a control character (YAML_RAW_NOT), refused.
        if (YAML_RAW_NOT.test(text)) return refused("verify");
        if (text === "") lines.splice(node.line, node.end - node.line, line.slice(0, node.colon));
        else {
          const body = node.multiline ? text.split("\n") : [text];
          lines.splice(node.line + 1, node.end - node.line - 1, ...body.map((each) => (each ? node.blockIndent + each : "")));
        }
      } else if (node.form === "multi") {
        token = text === "" ? null : formatValue(kind, text, node);
        lines.splice(node.line, node.end - node.line, token === null ? line.slice(0, node.colon) : splice(line, node.valueFrom, line.length, token));
      } else if (node.form === "none") {
        if (text === "") return { from: node.end, expect: (data) => data };
        token = formatValue(kind, text);
        lines.set(node.line, splice(line, node.colon, node.colon, ` ${token}`));
      } else if (text === "") {
        if (toml) token = '""';
        lines.set(node.line, toml ? splice(line, node.valueFrom, node.valueTo, '""') : splice(line, node.colon, node.valueTo, ""));
      } else {
        token = formatValue(kind, text, node);
        lines.set(node.line, splice(line, node.valueFrom, node.valueTo, token));
      }
      const block = node.form === "block";
      const folded = (words) => words.replace(/\s+/g, " ").trim();
      return {
        from: node.end,
        expect: (data) => setAt(data, node.path, block
          ? { [LOOSE]: (actual) => (text === "" ? actual === null : typeof actual === "string" && (node.multiline ? actual.replace(/\n+$/, "") === text : folded(actual) === folded(text))) }
          : token === null ? null : value(token)),
      };
    }
    case "bool": {
      if (node.readonly || node.type !== "bool" || node.form !== "inline") return refused("readonly");
      const on = op.on === true;
      const old = node.token ?? "";
      const word = toml ? String(on) : /^[A-Z]+$/.test(old) ? String(on).toUpperCase() : /^[A-Z]/.test(old) ? (on ? "True" : "False") : String(on);
      lines.set(node.line, splice(lines.at(node.line), node.valueFrom, node.valueTo, word));
      return { from: node.end, expect: (data) => setAt(data, node.path, on) };
    }
    case "rename": {
      const name = typeof op.name === "string" ? op.name.trim() : "";
      if (node.kind !== "entry" || node.keyless) return refused("readonly");
      if (!name) return refused("empty");
      if (name === node.key) return { from: node.end, expect: (data) => data };
      if (node.container.members.some((other) => other !== node && other.key === name)) return refused("duplicate");
      const written = formatKey(kind, name, node.keyQuote);
      lines.set(node.line, splice(lines.at(node.line), node.keyFrom, node.keyTo, written));
      return { from: node.end, expect: (data) => renameAt(data, node.path, toml ? name : value(written)) };
    }
    case "tag-add": {
      const text = typeof op.text === "string" ? op.text.replace(/\s+/g, " ").trim() : "";
      if (node.readonly || node.type !== "list") return refused("readonly");
      if (!text) return refused("empty");
      let token;
      let from;
      if (node.form === "items") {
        const last = node.items.at(-1);
        token = formatItem(kind, text, "items", last.quote, last.quote ? null : last.raw);
        lines.splice(last.line + 1, 0, last.prefix + token);
        from = last.line + 1;
      } else {
        const like = node.items[0]?.quote ?? (toml ? '"' : "");
        const lastRaw = node.items.at(-1) && !node.items.at(-1).quote ? node.items.at(-1).raw : null;
        token = formatItem(kind, text, "flow", like, lastRaw);
        lines.set(node.line, splice(lines.at(node.line), node.valueFrom, node.valueTo, `[${[...node.items.map((item) => item.raw), token].join(", ")}]`));
        from = node.end;
      }
      return { from, expect: (data) => { at(data, node.path)?.push?.(tokenValue(kind, token, node.form === "flow")); return data; } };
    }
    case "tag-remove": {
      const index = op.index;
      if (node.readonly || node.type !== "list") return refused("readonly");
      if (!Number.isInteger(index) || index < 0 || index >= node.items.length) return refused("missing");
      let from;
      if (node.form === "items") {
        const gone = node.items[index];
        lines.splice(gone.line, 1);
        if (node.items.length === 1) lines.set(node.line, splice(lines.at(node.line), node.colon, node.colon, " []"));
        from = gone.line + 1;
      } else {
        lines.set(node.line, splice(lines.at(node.line), node.valueFrom, node.valueTo, `[${node.items.filter((_, k) => k !== index).map((item) => item.raw).join(", ")}]`));
        from = node.end;
      }
      return { from, expect: (data) => { at(data, node.path)?.splice?.(index, 1); return data; } };
    }
    case "remove": {
      if (holdsReferenced(node)) return refused("referenced");
      const gone = [];
      const from = removeIn(lines, node, toml, gone);
      return { from, expect: (data) => gone.reduce((inner, step) => step(inner), data) };
    }
    case "insert": {
      const where = ["end", "above", "below", "item"].includes(op.where) ? op.where : null;
      if (!where) return refused("op");
      if (where === "item" && node.kind !== "item") return refused("op");
      const place = placeOf(model, where === "end" ? null : node, where);
      const key = typeof op.key === "string" ? op.key.trim() : "";
      const text = typeof op.value === "string" ? op.value.replace(/\s*[\r\n]+\s*/g, " ").trim() : "";
      if (place.kind === "item" ? !text : !key) return refused("empty");
      const box = where === "end" ? model.top : node.container;
      if (place.kind === "entry" && siblingsOf(model, place.parentRef).some((other) => other.key === key)) return refused("duplicate");
      const token = text ? formatValue(kind, text) : "";
      const keyToken = key ? formatKey(kind, key) : "";
      let from;
      let made;
      if (toml) {
        const pair = `${keyToken} = ${token || '""'}`;
        if (place.kind === "mapItem") lines.splice(place.line, 0, `[[${place.array}]]`, pair);
        else lines.splice(place.line, 0, " ".repeat(Math.max(0, place.col)) + pair);
        from = place.line;
        made = place.kind === "mapItem" ? { line: place.line + 1, col: 0 } : { line: place.line, col: Math.max(0, place.col) };
      } else {
        const content = place.kind === "item" ? `- ${token}` : place.kind === "mapItem" ? `- ${keyToken}:${token ? ` ${token}` : ""}` : `${keyToken}:${token ? ` ${token}` : ""}`;
        if (place.inline) {
          const { line, col } = place.inline;
          const old = lines.at(line);
          lines.set(line, old.slice(0, col) + content);
          lines.splice(line + 1, 0, " ".repeat(col) + old.slice(col));
          from = line + 1;
          made = { line, col };
        } else {
          lines.splice(place.line, 0, " ".repeat(place.col) + content);
          from = place.line;
          made = { line: place.line, col: place.kind === "mapItem" ? place.col + 2 : place.col };
        }
      }
      // Where in its box the new row is: after every member that starts before it.
      const before = place.inline ? place.inline.line : place.line;
      const index = box.members.filter((member) => member.line < before).length;
      const fresh = text ? value(token) : toml ? "" : null;
      const keyValue = toml ? key : value(keyToken);
      const boxPath = box.owner ? box.owner.path : [];
      return {
        from, made,
        expect: (data) => (place.kind === "item" ? insertAt(data, boxPath, index, null, fresh)
          : place.kind === "mapItem" ? insertAt(data, boxPath, index, null, new Map([[keyValue, fresh]]))
          : insertAt(data, boxPath, index, keyValue, fresh)),
      };
    }
    default:
      return refused("op");
  }
}

// A key or item taken out: its lines; the last one of a box takes its owner's value to nothing (a list to []), or the
// owner itself when that is an item; one sharing its line with a "- " (the first of an item's map or list) leaves the
// "- " to the next one. `gone` gathers what it does to the data. Returns the first line whose lines moved.
function removeIn(lines, node, toml, gone) {
  const box = node.container;
  if (toml) {
    lines.splice(node.line, node.end - node.line);
    gone.push((data) => deleteAt(data, node.path));
    if (node.form === "tomlItem" && box.members.length === 1) gone.push((data) => deleteAt(data, box.owner.path));
    return node.end;
  }
  if (box.members.length === 1 && box.owner) {
    const owner = box.owner;
    if (owner.kind === "item") return removeIn(lines, owner, toml, gone);
    lines.splice(owner.line, owner.end - owner.line, lines.at(owner.line).slice(0, owner.colon) + (box.kind === "seq" ? " []" : ""));
    gone.push((data) => setAt(data, owner.path, box.kind === "seq" ? [] : null));
    return owner.end;
  }
  gone.push((data) => deleteAt(data, node.path));
  if (!node.inline) {
    lines.splice(node.line, node.end - node.line);
    return node.end;
  }
  const next = box.members[node.index + 1];
  lines.set(node.line, lines.at(node.line).slice(0, node.col) + lines.at(next.line).slice(next.col));
  lines.splice(node.line + 1, next.line - node.line);
  return next.line + 1;
}

export { clone, NEVER };
