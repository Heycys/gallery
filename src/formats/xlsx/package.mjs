import { XmlError, createXmlReader } from "./xml.mjs";

// A workbook's package (ECMA-376 Part 2, the Open Packaging Conventions): its parts by name, their content types
// ([Content_Types].xml) and the relationships between them (_rels/*.rels). The zip itself is read by the caller and handed in (a
// worker of the server reads it with src/transfer/zip.mjs: formats never import transfer): { entries: [{ name, size }], stream(entry)
// (the part's bytes as they inflate: an async iterable of Uint8Array), read?(entry) }. Here:
//  - a part is found by its name, and when that misses, by its name with the case folded (a relationship written in another case
//    than the zip's name: OPC names are not case-sensitive);
//  - a relationship's target is made a part name from the folder of the part that holds it (../ and ./ read; an absolute /xl/… from
//    the package's root; %-escapes read; a backslash a slash): one that climbs out of the package, or whose TargetMode is External,
//    is no part of it and is never followed (no file, no address is ever opened for one);
//  - every byte read is counted against the read's budget (`budget`: { inflated, most, check() }): past `most` the read stops
//    (`LimitError` "inflate"); check() is asked between blocks (a cancel, a time: it throws to stop);
//  - the workbook is the package's main part, found by its relationship (officeDocument) and its content type, never by an assumed
//    name (xl/workbook.xml is only the usual one): a binary workbook (.xlsb) and a package that holds no workbook are told apart.
// Only the parts that are read are ever inflated: a VBA project, ActiveX, embedded objects, external links' parts and data
// connections are named here and never opened (`NEVER_READ`).

/** The content types and the relationships of a part kept at most (a zip of this many entries is refused: ./index.mjs ENTRIES_MOST). */
const NAMES_MOST = 100_000;

export class LimitError extends Error {
  constructor(reason) {
    super(`limit: ${reason}`);
    this.code = "limit";
    this.reason = reason;
  }
}

/** A problem that makes a workbook unreadable: "corrupt", "xlsb", "not-a-workbook" (`problem`), with what was wrong (`detail`). */
export class BookError extends Error {
  constructor(problem, detail = "") {
    super(`${problem}${detail ? `: ${detail}` : ""}`);
    this.code = "book";
    this.problem = problem;
    this.detail = detail;
  }
}

const MAIN_TYPES = new Set([
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml",
  "application/vnd.ms-excel.sheet.macroenabled.main+xml",
  "application/vnd.ms-excel.template.macroenabled.main+xml",
  "application/vnd.ms-excel.addin.macroenabled.main+xml",
]);
const BINARY_MAIN = "application/vnd.ms-excel.sheet.binary.macroenabled.main";
const OTHER_OFFICE = /wordprocessingml|presentationml|ms-word|ms-powerpoint/;

/** The parts of a package a reader of cells never opens (their names' patterns). */
export const NEVER_READ = [/(^|\/)vbaProject\.bin$/i, /(^|\/)vbaProjectSignature/i, /(^|\/)activeX\//i, /(^|\/)embeddings\//i, /(^|\/)externalLinks\//i, /(^|\/)connections\.xml$/i, /(^|\/)customXml\//i, /(^|\/)queryTables\//i];

/** The last segment of a relationship's type (…/relationships/worksheet is "worksheet"), the same in Transitional and Strict. */
export const relKind = (type) => String(type ?? "").slice(String(type ?? "").lastIndexOf("/") + 1);

/** The part name `target` stands for, said in part `source` (null: outside the package, or no target). */
export function resolveTarget(source, target) {
  if (typeof target !== "string" || target.length === 0) return null;
  let text = target.replace(/\\/g, "/");
  const cut = text.search(/[?#]/);
  if (cut >= 0) text = text.slice(0, cut);
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return null; // a URI with a scheme (file:, http:): not a part
  try {
    text = decodeURIComponent(text);
  } catch {
    // a % that is not an escape: the name as written
  }
  const parts = text.startsWith("/") ? [] : String(source ?? "").split("/").slice(0, -1);
  for (const segment of text.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(segment);
  }
  return parts.length ? parts.join("/") : null;
}

/** The relationships part of part `name` (xl/workbook.xml's is xl/_rels/workbook.xml.rels; the package's own _rels/.rels). */
export const relsOf = (name) => {
  const at = name.lastIndexOf("/");
  return `${name.slice(0, at + 1)}_rels/${name.slice(at + 1)}.rels`;
};

/**
 * A package over `zip` (above), reads counted in `budget`: { find(name), has(name), parse(name, handler) (the part streamed through
 * an XML reader with `handler`), blocks(name) (the part's bytes as they inflate, counted the same way: ./patch/ reads places in them), relationships(name) ([{ id, kind, type, target }] of part `name`, external ones left out), types
 * (the content types: of(name)), entries, opened (the names of the parts read, in order: a test's) }.
 */
export function openPackage(zip, budget) {
  const byName = new Map();
  const byFolded = new Map();
  for (const entry of zip.entries) {
    byName.set(entry.name, entry);
    const folded = entry.name.toLowerCase();
    if (!byFolded.has(folded)) byFolded.set(folded, entry);
  }
  const opened = [];
  const find = (name) => (typeof name === "string" ? byName.get(name) ?? byFolded.get(name.toLowerCase()) ?? null : null);

  const entryOf = (name) => {
    const entry = find(name);
    if (!entry) throw new BookError("corrupt", `no part ${name}`);
    if (NEVER_READ.some((pattern) => pattern.test(entry.name))) throw new BookError("corrupt", `${entry.name} is never read`);
    opened.push(entry.name);
    return entry;
  };
  // What a part's zip threw, as the workbook's own problem.
  const said = (entry, error) => {
    if (error instanceof LimitError || error instanceof BookError || error?.code === "limit" || error?.code === "cancelled") return error;
    return new BookError("corrupt", `${entry.name}: ${error instanceof XmlError ? error.reason : error?.code === "size" ? "its size is not what the zip says" : String(error?.message ?? error)}`);
  };
  async function* inflated(entry) {
    for await (const chunk of zip.stream(entry)) {
      budget.inflated += chunk.length;
      if (budget.inflated > budget.most) throw new LimitError("inflate");
      yield chunk;
      budget.check?.();
    }
  }

  async function parse(name, handler) {
    const entry = entryOf(name);
    const reader = createXmlReader(handler);
    try {
      for await (const chunk of inflated(entry)) {
        reader.write(chunk);
        if (reader.state.halted) break;
      }
      reader.end();
    } catch (error) {
      throw said(entry, error);
    }
    return reader;
  }

  async function* blocks(name) {
    const entry = entryOf(name);
    try {
      yield* inflated(entry);
    } catch (error) {
      throw said(entry, error);
    }
  }

  // ---------- content types ----------
  let types = null;
  async function contentTypes() {
    if (types) return types;
    const defaults = new Map();
    const overrides = new Map();
    if (find("[Content_Types].xml")) {
      await parse("[Content_Types].xml", {
        open(tag) {
          if (tag.name === "Default") {
            const extension = tag.get("Extension");
            const type = tag.get("ContentType");
            if (extension && type && defaults.size < NAMES_MOST) defaults.set(extension.toLowerCase(), type.toLowerCase());
          } else if (tag.name === "Override") {
            const part = tag.get("PartName");
            const type = tag.get("ContentType");
            if (part && type && overrides.size < NAMES_MOST) overrides.set(part.replace(/^\//, "").toLowerCase(), type.toLowerCase());
          }
        },
      });
    }
    types = {
      present: find("[Content_Types].xml") !== null,
      overrides,
      of(name) {
        if (!name) return null;
        const folded = name.toLowerCase();
        if (overrides.has(folded)) return overrides.get(folded);
        const dot = folded.lastIndexOf(".");
        return dot >= 0 ? defaults.get(folded.slice(dot + 1)) ?? null : null;
      },
    };
    return types;
  }

  // ---------- relationships ----------
  async function relationships(name) {
    const rels = name === "" ? "_rels/.rels" : relsOf(name);
    if (!find(rels)) return [];
    const out = [];
    await parse(rels, {
      open(tag) {
        if (tag.name !== "Relationship" || out.length >= NAMES_MOST) return;
        if ((tag.get("TargetMode") ?? "").toLowerCase() === "external") return; // never followed
        const type = tag.get("Type") ?? "";
        out.push({ id: tag.get("Id") ?? "", type, kind: relKind(type), target: resolveTarget(name, tag.get("Target")) });
      },
    });
    return out;
  }

  /** The workbook part: its name and whether it is a macro-enabled one; throws BookError "xlsb" or "not-a-workbook". */
  async function mainPart() {
    const known = await contentTypes();
    const root = await relationships("");
    const office = root.find((each) => each.kind === "officeDocument" && each.target && find(each.target));
    const candidates = [];
    if (office) candidates.push(find(office.target).name);
    for (const [part, type] of known.overrides) if (MAIN_TYPES.has(type) || type === BINARY_MAIN) candidates.push(find(part)?.name ?? part);
    for (const name of candidates) {
      const type = known.of(name);
      if (type === BINARY_MAIN || /\.bin$/i.test(name)) throw new BookError("xlsb");
      if (find(name) && (MAIN_TYPES.has(type) || (!known.present && /\.xml$/i.test(name)))) return { name: find(name).name, macro: /macroenabled/.test(type ?? "") };
    }
    if (!known.present) throw new BookError("not-a-workbook", "no [Content_Types].xml");
    if ([...known.overrides.values()].some((type) => OTHER_OFFICE.test(type))) throw new BookError("not-a-workbook", "another kind of Office file");
    if (candidates.length) throw new BookError("corrupt", "the workbook part is missing");
    throw new BookError("not-a-workbook", "no workbook part");
  }

  return { entries: zip.entries, opened, find, has: (name) => find(name) !== null, parse, blocks, relationships, contentTypes, mainPart };
}
