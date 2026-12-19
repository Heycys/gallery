import { isAlias, isMap, isScalar, isSeq, parseDocument, visit } from "yaml";

// The front matter read as a tree of properties (docs/folders.md "The properties"; the design's properties-spec.md,
// 第三节): every key and item with where it stands in the front matter's own lines (src/shared/front-matter.mjs
// describes the model, which the page's property table draws from and front-matter-write.mjs writes by). YAML (---) is
// read by the `yaml` package (its nodes' ranges in the text), TOML (+++) by hand, as far as the table changes it; what
// the table cannot change exactly (an anchor and what it holds, a reference, a type tag, a map or nested list written on
// one line, a value that starts on a line of its own, nesting past six levels) only shows, and a front matter the
// reading does not understand (YAML the package refuses, a top level that is no map of keys, a TOML line of no key)
// only shows whole (`locked`). Each node carries, besides the model's plain fields, where its value is in the data the
// text reads as (`path`, not enumerable: the server's check of a write, never sent to the page). Pure.

const indentOf = (line) => /^[ \t]*/.exec(line)[0].length;
const quoteOf = (token) => (token[0] === '"' || token[0] === "'" ? token[0] : "");
const hidden = (node, name, value) => Object.defineProperty(node, name, { value, enumerable: false, writable: true });
const shape = () => Object.assign(new Error("shape"), { shape: true });

// Lines and where each starts in `text` (any line ending).
function linesOf(text) {
  const lines = [];
  const starts = [];
  const pattern = /\r\n|\n|\r/g;
  let at = 0;
  for (let match; (match = pattern.exec(text)); ) {
    starts.push(at);
    lines.push(text.slice(at, match.index));
    at = match.index + match[0].length;
  }
  starts.push(at);
  lines.push(text.slice(at));
  return { lines, starts };
}

// ---------------------------------------------------------------- YAML

function readYaml(inner) {
  const { lines, starts } = linesOf(inner);
  const lineOf = (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return low;
  };
  const colOf = (offset) => offset - starts[lineOf(offset)];
  const model = { kind: "yaml", locked: "", addAt: 0, rows: [] };
  let doc;
  try {
    doc = parseDocument(inner, { prettyErrors: false });
  } catch {
    model.locked = "locked";
    return model;
  }
  if (doc.errors.length > 0) model.locked = "locked";
  const top = doc.contents;
  if (top !== null && !(isMap(top) && !top.flow)) {
    model.locked = "locked";
    return model;
  }

  // The last line a value takes ([start, end) of its own: blank lines after it are not its).
  const lastLine = (owner, node) => {
    let end = owner.line + 1;
    if (node?.range && node.range[1] > node.range[0]) end = Math.max(end, lineOf(node.range[1] - 1) + 1);
    while (end - 1 > owner.line && !lines[end - 1].trim()) end--;
    return end;
  };
  // What a value written on one line shows, flattened: a map written on one line "a 1 · b 2", anything else its source.
  const flat = (node) => {
    const source = inner.slice(node.range[0], node.range[1]).replace(/\s*(?:\r\n|\n|\r)\s*/g, " ");
    if (!isMap(node)) return source;
    return node.items.map((pair) => `${isScalar(pair.key) ? String(pair.key.value) : "?"} ${pair.value && isScalar(pair.value) ? String(pair.value.value ?? "") : pair.value ? inner.slice(pair.value.range[0], pair.value.range[1]) : ""}`.trim()).join(" · ");
  };

  // A key (`pair`) at `level`, its value in `path` of the data.
  function entryOf(pair, level, path) {
    const key = pair.key;
    if (!isScalar(key) || !key.range || key.anchor || key.tag) throw shape();
    const [from, to] = key.range;
    const line = lineOf(from);
    if (lineOf(Math.max(from, to - 1)) !== line) throw shape();
    const text = lines[line];
    const col = from - starts[line];
    if (!/^[ \t]*(?:-[ \t]+)*$/.test(text.slice(0, col))) throw shape(); // an explicit key (? key), a key after something else
    const keyQuote = key.type === "QUOTE_DOUBLE" ? '"' : key.type === "QUOTE_SINGLE" ? "'" : key.type === "PLAIN" ? "" : null;
    if (keyQuote === null) throw shape();
    const keyTo = col + (to - from);
    let colon = keyTo;
    while (text[colon] === " " || text[colon] === "\t") colon++;
    if (text[colon] !== ":") throw shape();
    const entry = {
      kind: "entry", line, end: line + 1, col, inline: indentOf(text) < col, level,
      key: keyQuote ? String(key.value ?? "") : text.slice(col, keyTo), keyFrom: col, keyTo, keyQuote, colon: colon + 1,
    };
    hidden(entry, "path", [...path, key.value]);
    return Object.assign(entry, guarded(() => valueOf(pair.value, entry, colon + 1, level, entry.path)));
  }

  // An item of a block list (`node`, its value) at `level`, `index` in it.
  function itemOf(node, level, path) {
    if (!node?.range) throw shape();
    let dash = node.range[0] - 1;
    while (dash >= 0 && (inner[dash] === " " || inner[dash] === "\t")) dash--;
    if (inner[dash] !== "-") throw shape(); // an item whose value starts on a line of its own
    const line = lineOf(dash);
    const col = dash - starts[line];
    const text = lines[line];
    let contentCol = col + 1;
    while (text[contentCol] === " " || text[contentCol] === "\t") contentCol++;
    const item = { kind: "item", line, end: line + 1, col, inline: indentOf(text) < col, level, contentCol, colon: col + 1 };
    hidden(item, "path", path);
    return Object.assign(item, guarded(() => valueOf(node, item, contentCol, level, path)));
  }

  // A value that cannot be read as the table reads it shows as its words, read-only.
  function guarded(read) {
    try {
      return read();
    } catch (error) {
      if (!error.shape) throw error;
      return { type: "raw", form: "raw", text: "", readonly: "shape" };
    }
  }

  // What stands at column `at` of its owner's line (a key's after its colon, an item's after its "- "), or below it.
  function valueOf(node, owner, at, level, path) {
    const text = lines[owner.line];
    if (node === null || node === undefined) return { type: "empty", form: "none" };
    if (!node.range) throw shape();
    const [from, to] = node.range;
    const startLine = lineOf(from);
    owner.end = lastLine(owner, node);
    const same = startLine === owner.line;
    const valueFrom = same ? from - starts[startLine] : -1;
    // An anchor and a type tag between the colon (the "- ") and the value.
    const props = text.slice(at, same ? valueFrom : text.length).replace(/\s#.*$/, "");
    const tag = node.tag ? /!\S*/.exec(props)?.[0] ?? node.tag : null;
    const anchored = (value) => (node.anchor ? { ...value, anchor: node.anchor, readonly: "anchor" } : value);
    if (isAlias(node)) return { type: "alias", form: "raw", alias: node.source, readonly: "alias" };
    if (tag) return { type: "tagged", form: "raw", tag, text: isScalar(node) ? String(node.value ?? "") : flat(node), readonly: "tag", ...(node.anchor ? { anchor: node.anchor } : {}) };
    if (isScalar(node)) {
      if (from === to && node.value === null) return anchored(node.anchor ? { type: "empty", form: "raw" } : { type: "empty", form: "none" });
      if (!same) return { type: "raw", form: "raw", text: String(node.value ?? ""), readonly: "shape" };
      if (node.type === "BLOCK_LITERAL" || node.type === "BLOCK_FOLDED") {
        const header = /^[|>][0-9+-]*/.exec(text.slice(valueFrom))?.[0] ?? "";
        if (!header || /\d/.test(header)) return { type: "raw", form: "raw", text: String(node.value ?? ""), readonly: "shape" };
        const body = lines.slice(owner.line + 1, owner.end).filter((each) => each.trim());
        const blockIndent = " ".repeat(body.length ? Math.min(...body.map(indentOf)) : owner.col + 2);
        const value = String(node.value ?? "").replace(/\n+$/, "");
        return anchored({ type: value ? "text" : "empty", form: "block", multiline: header[0] === "|", blockIndent, text: value, token: header, valueFrom, valueTo: valueFrom + header.length });
      }
      const quote = node.type === "QUOTE_DOUBLE" ? '"' : node.type === "QUOTE_SINGLE" ? "'" : "";
      if (lineOf(Math.max(from, to - 1)) > startLine) return anchored({ type: "text", form: "multi", text: String(node.value ?? ""), quote, valueFrom });
      const token = text.slice(valueFrom, to - starts[startLine]);
      const span = { token, valueFrom, valueTo: valueFrom + token.length, quote };
      if (node.value === null || (quote && node.value === "")) return anchored({ type: "empty", form: "inline", ...span });
      if (typeof node.value === "boolean") return anchored({ type: "bool", form: "inline", on: node.value, ...span });
      return anchored({ type: "text", form: "inline", text: quote ? String(node.value) : token, ...span });
    }
    if (isSeq(node) && node.flow) {
      const plain = same && lineOf(Math.max(from, to - 1)) === startLine && node.items.every((item) => isScalar(item) && item.range && !item.anchor && !item.tag && item.type !== "BLOCK_LITERAL" && item.type !== "BLOCK_FOLDED");
      if (!plain) return anchored({ type: "raw", form: "raw", text: flat(node), readonly: "flowmap" });
      const token = text.slice(valueFrom, to - starts[startLine]);
      const items = node.items.map((item) => {
        const raw = inner.slice(item.range[0], item.range[1]);
        const quote = quoteOf(raw);
        return { raw, text: quote ? String(item.value ?? "") : raw, quote };
      });
      return anchored({ type: "list", form: "flow", items, token, valueFrom, valueTo: valueFrom + token.length });
    }
    if (isMap(node) && node.flow) return anchored({ type: "raw", form: "raw", text: flat(node), readonly: "flowmap" });
    if (same && owner.kind === "entry") throw shape(); // a block map or list cannot start on its key's line
    if (level >= 6) return anchored({ type: "raw", form: "raw", text: flat(node), readonly: "deep" });
    if (isSeq(node)) {
      const items = node.items.map((item, index) => itemOf(item, level + 1, [...path, index]));
      // Every item a plain value on a "- " line of its own: a list of tags.
      if (!node.anchor && items.length > 0 && items.every((item) => item.type === "text" && item.form === "inline" && !item.inline && !item.anchor)) {
        return { type: "list", form: "items", items: items.map((item) => ({ line: item.line, prefix: lines[item.line].slice(0, item.contentCol), raw: item.token, text: item.text, quote: item.quote })) };
      }
      return anchored({ type: "seq", form: "seq", children: items });
    }
    if (isMap(node)) return anchored({ type: "map", form: "map", children: node.items.map((pair) => entryOf(pair, level + 1, path)) });
    throw shape();
  }

  try {
    for (const pair of top?.items ?? []) {
      let entry;
      try {
        entry = entryOf(pair, 0, []);
      } catch (error) {
        if (!error.shape) throw error;
        model.locked = "locked";
        continue;
      }
      model.rows.push(entry);
    }
  } catch {
    model.locked = "locked";
    model.rows = [];
  }
  // The comments of the top level: a line of `#` at its start no key's lines hold.
  const held = new Set();
  for (const row of model.rows) for (let line = row.line; line < row.end; line++) held.add(line);
  lines.forEach((text, line) => {
    if (!held.has(line) && /^#/.test(text)) model.rows.push({ kind: "comment", line, text: text.replace(/^#\s?/, "") });
  });
  model.rows.sort((a, b) => a.line - b.line);
  const last = model.rows.at(-1);
  model.addAt = last ? (last.kind === "comment" ? last.line + 1 : last.end) : lines.length === 1 && lines[0] === "" ? 0 : lines.length;
  // An anchor another value names (*name) is never taken away.
  const named = new Set();
  visit(doc, { Alias: (_, node) => { named.add(node.source); } });
  const mark = (node) => {
    if (node.anchor && named.has(node.anchor)) node.referenced = true;
    for (const child of node.children ?? []) mark(child);
  };
  for (const row of model.rows) if (row.kind !== "comment") mark(row);
  return model;
}

// ---------------------------------------------------------------- TOML

const TOML_KEY = /^([ \t]*)("(?:[^"\\]|\\.)*"|'[^']*'|[A-Za-z0-9_.-]+)[ \t]*=[ \t]*/;
/** A TOML value written bare: a number, a boolean, a date or time. */
export const TOML_BARE = /^(?:[+-]?(?:\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?|inf|nan)|0x[0-9a-fA-F_]+|0o[0-7_]+|0b[01_]+|true|false|\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?|\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/;

// Where a TOML value written at column `at` of `line` starts and ends (a comment after it left out).
export function valueSpan(line, at) {
  let from = at;
  while (from < line.length && (line[from] === " " || line[from] === "\t")) from++;
  const rest = line.slice(from);
  let to;
  const triple = /^("""|''')/.exec(rest);
  if (triple) {
    const close = line.indexOf(triple[1], from + 3);
    to = close < 0 ? line.length : close + 3;
  } else if (rest[0] === "#") to = from;
  else if (rest[0] === '"') {
    let index = from + 1;
    while (index < line.length && line[index] !== '"') index += line[index] === "\\" ? 2 : 1;
    to = Math.min(index + 1, line.length);
  } else if (rest[0] === "'") {
    const close = line.indexOf("'", from + 1);
    to = close < 0 ? line.length : close + 1;
  } else if (rest[0] === "[" || rest[0] === "{") {
    const close = line.lastIndexOf(rest[0] === "[" ? "]" : "}");
    to = close < from ? line.length : close + 1;
  } else {
    const comment = /\s#/.exec(rest);
    to = comment ? from + comment.index : line.length;
  }
  while (to > from && (line[to - 1] === " " || line[to - 1] === "\t")) to--;
  return { from, to };
}

// A TOML string's words: a basic one's escapes undone, a literal one as it is.
export function tomlString(token) {
  if (token.startsWith("'")) return token.slice(1, -1);
  return token.slice(1, -1).replace(/\\(u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|.)/g, (_, code) => {
    if (code[0] === "u" || code[0] === "U") return String.fromCodePoint(parseInt(code.slice(1), 16));
    return { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", '"': '"', "\\": "\\" }[code] ?? code;
  });
}

// The items of an array written on one line ([a, "b"]): [{ raw, text, quote }], null for one holding an array or a table.
export function flowItems(token) {
  const inner = token.slice(1, -1);
  if (/[[\]{}]/.test(inner.replace(/"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'/g, ""))) return null;
  const parts = [];
  let part = "";
  let quote = "";
  for (let index = 0; index < inner.length; index++) {
    const ch = inner[index];
    if (quote) {
      part += ch;
      if (ch === "\\" && quote === '"') part += inner[++index] ?? "";
      else if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      part += ch;
    } else if (ch === ",") {
      parts.push(part);
      part = "";
    } else part += ch;
  }
  parts.push(part);
  const trimmed = parts.map((raw) => raw.trim());
  if (trimmed.slice(0, -1).some((raw) => !raw)) return null; // [a, , b]
  return trimmed.filter(Boolean).map((raw) => ({ raw, text: quoteOf(raw) ? tomlString(raw) : raw, quote: quoteOf(raw) }));
}

function readToml(inner) {
  const { lines } = linesOf(inner);
  const model = { kind: "toml", locked: "", addAt: 0, rows: [] };
  let box = null; // the table keys go into (null: the top level)
  let array = null;
  const group = (fields) => {
    const node = { kind: "entry", inline: false, level: 0, ...fields, children: [] };
    hidden(node, "path", [fields.key]);
    model.rows.push(node);
    return node;
  };
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at];
    if (!line.trim()) continue;
    if (/^\s*#/.test(line)) {
      if (!box) model.rows.push({ kind: "comment", line: at, text: line.trim().replace(/^#\s?/, "") });
      continue;
    }
    const arrayHead = /^(\s*\[\[\s*)([^\]]+?)\s*\]\]\s*(?:#.*)?$/.exec(line);
    if (arrayHead) {
      const name = arrayHead[2];
      if (!array || array.key !== name) array = group({ key: name, keyless: true, type: "seq", form: "tomlArray", line: at, end: at + 1, col: -1 });
      const item = { kind: "item", type: "map", form: "tomlItem", line: at, end: at + 1, col: 0, inline: false, level: 1, array: name, contentCol: 0, children: [] };
      hidden(item, "path", [name, array.children.length]);
      array.children.push(item);
      array.end = item.end;
      box = item;
      continue;
    }
    const header = /^(\s*\[\s*)([^\][]+?)(\s*\])\s*(?:#.*)?$/.exec(line);
    if (header) {
      array = null;
      const raw = header[2];
      const quote = quoteOf(raw);
      box = group({ key: quote ? tomlString(raw) : raw, keyQuote: quote, keyless: !quote && raw.includes("."), keyFrom: header[1].length, keyTo: header[1].length + raw.length, col: header[1].length, line: at, end: at + 1, type: "map", form: "table" });
      continue;
    }
    const pair = TOML_KEY.exec(line);
    if (!pair) {
      model.locked = "locked";
      continue;
    }
    const owner = box;
    const rawKey = pair[2];
    const keyQuote = quoteOf(rawKey);
    const key = keyQuote ? tomlString(rawKey) : rawKey;
    const prop = {
      kind: "entry", line: at, end: at + 1, col: pair[1].length, inline: false, level: owner ? owner.level + 1 : 0,
      key, keyFrom: pair[1].length, keyTo: pair[1].length + rawKey.length, keyQuote, colon: pair[0].length,
      ...(!keyQuote && rawKey.includes(".") ? { keyless: true } : {}),
    };
    hidden(prop, "path", [...(owner ? owner.path : []), key]);
    const span = valueSpan(line, pair[0].length);
    const token = line.slice(span.from, span.to);
    Object.assign(prop, { valueFrom: span.from, valueTo: span.to, token });
    const triple = /^("""|''')/.exec(token);
    if ((triple && !(token.length >= 6 && token.endsWith(triple[1]))) || (token.startsWith("[") && !token.endsWith("]"))) {
      const close = triple ? triple[1] : "]";
      let end = at + 1;
      while (end < lines.length && !lines[end].includes(close)) end++;
      prop.end = Math.min(end + 1, lines.length);
      Object.assign(prop, { type: "raw", form: "raw", readonly: "shape", text: [token, ...lines.slice(at + 1, prop.end).map((each) => each.trim())].join(" ") });
      at = prop.end - 1;
    } else if (triple || token.startsWith("{")) Object.assign(prop, { type: "raw", form: "raw", readonly: triple ? "shape" : "flowmap", text: triple ? token.slice(3, -3) : token.slice(1, -1).trim().replace(/\s*=\s*/g, " ").replace(/\s*,\s*/g, " · ") });
    else if (token.startsWith("[")) {
      const items = flowItems(token);
      Object.assign(prop, items ? { type: "list", form: "flow", items } : { type: "raw", form: "raw", readonly: "flowmap", text: token });
    } else if (token === "true" || token === "false") Object.assign(prop, { type: "bool", form: "inline", on: token === "true" });
    else if (token === '""' || token === "''") Object.assign(prop, { type: "empty", form: "inline", quote: token[0] });
    else if (quoteOf(token) || TOML_BARE.test(token)) Object.assign(prop, { type: "text", form: "inline", quote: quoteOf(token), text: quoteOf(token) ? tomlString(token) : token });
    else {
      model.locked = "locked";
      Object.assign(prop, { type: "raw", form: "raw", readonly: "shape", text: token });
    }
    if (owner) {
      owner.children.push(prop);
      owner.end = prop.end;
      if (owner.kind === "item") model.rows.find((row) => row.children?.includes(owner)).end = prop.end;
    } else model.rows.push(prop);
  }
  // 添加属性 and an insert of the top level stop before the first table, past the blank lines before it.
  const table = model.rows.find((row) => row.form === "table" || row.form === "tomlArray");
  if (table) {
    let line = table.line;
    while (line > 0 && !lines[line - 1].trim()) line--;
    model.addAt = line;
  } else {
    const last = model.rows.at(-1);
    model.addAt = last ? (last.kind === "comment" ? last.line + 1 : last.end) : lines.length === 1 && lines[0] === "" ? 0 : lines.length;
  }
  return model;
}

/** The data a TOML front matter's model reads as (Maps in order, arrays, scalars), for the check of a write. */
export function tomlData(model) {
  const scalar = (token) => {
    if (quoteOf(token)) return tomlString(token);
    if (token === "true" || token === "false") return token === "true";
    if (/^[+-]?\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?$/.test(token) && !/^\d{4}-/.test(token)) return Number(token.replace(/_/g, ""));
    return token;
  };
  const value = (node) => {
    if (node.form === "table" || node.form === "tomlItem") return new Map(node.children.map((child) => [child.key, value(child)]));
    if (node.form === "tomlArray") return node.children.map(value);
    if (node.type === "list") return node.items.map((item) => scalar(item.raw));
    if (node.type === "bool") return node.on;
    if (node.type === "empty") return "";
    if (node.type === "text") return scalar(node.token);
    return `raw:${node.text}`;
  };
  return new Map(model.rows.filter((row) => row.kind !== "comment").map((row) => [row.key, value(row)]));
}

/**
 * The front matter `inner` (its lines between the fences, as the file writes them) read as a model
 * (src/shared/front-matter.mjs): `kind` "yaml" (---) or "toml" (+++), `hash` the source's (fences and all).
 */
export function readFrontMatter(kind, inner, hash = "") {
  const model = kind === "toml" ? readToml(inner) : readYaml(inner);
  model.hash = hash;
  return model;
}

/**
 * A front matter's source (fences and all) as lines, each with its line ending (the closing fence's none: what follows
 * is the file's); `inner` its own lines (between the fences, numbered from 0) as front-matter-write.mjs edits them, a
 * line put in ending with `eol`; `innerText()` those lines as the reading takes them; `text()` the source again.
 */
export function frontLines(source, eol = "\n") {
  const texts = [];
  const ends = [];
  const pattern = /\r\n|\n|\r/g;
  let at = 0;
  for (let match; (match = pattern.exec(source)); ) {
    texts.push(source.slice(at, match.index));
    ends.push(match[0]);
    at = match.index + match[0].length;
  }
  texts.push(source.slice(at));
  ends.push("");
  return {
    inner: {
      at: (index) => texts[index + 1],
      set: (index, text) => { texts[index + 1] = text; },
      splice: (index, count, ...made) => {
        texts.splice(index + 1, count, ...made);
        ends.splice(index + 1, count, ...made.map(() => eol));
      },
      get length() { return Math.max(0, texts.length - 2); },
    },
    innerText: () => texts.slice(1, -1).map((text, index) => text + (index < texts.length - 3 ? ends[index + 1] : "")).join(""),
    text: () => texts.map((text, index) => text + ends[index]).join(""),
  };
}

/** The model of a front matter whose source (fences and all) is `source`, `hash` its hash. */
export const frontMatterModel = (kind, source, hash = "") => readFrontMatter(kind, frontLines(source).innerText(), hash);
