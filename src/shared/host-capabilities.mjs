import { FORMATS, PREVIEWS, fileKindOf, formatById, previewById, previewLimit, rowNamed } from "./format-rows.mjs";
import { QUOTE_PROVIDERS } from "./host-quote.mjs";
import { LANGUAGES, inLanguage, t } from "./i18n/index.mjs";
import { TEXT_EDIT_LIMIT, TEXT_LIMITED_LIMIT } from "./text-tiers.mjs";

// What a host may do with a file in an embedded panel (docs/folders.md "What a panel can do"): one table, made of the rows of
// ./format-rows.mjs (FORMATS, PREVIEWS: no extension is written here), which the host's supports request, a panel's ready and the
// command line all answer from (supportsAnswer, effective). Pure: no DOM, no Node, no disk; a page, the server and a host's bundle
// load it.
//
// The actions (HOST_ACTIONS): view (show it), source (show its text as written), locate (bring a place of it into view: a line, a
// heading, an offset, a record), quote (hand the host what the reader selected), annotate (keep notes on it), edit (change it in
// the panel and save), export (make it a file for a reader, as Gallery's 导出 does). Each is true, or { no, words, actions }: `no`
// the reason's code (HOST_REASONS), `words` it said to the reader in the UI's language (or `lang`'s), `actions` what may be done
// instead (NO_ACTIONS: the host's to offer, a page's to show as buttons), none for none.
//
// The reasons:
//   format             this kind of file has no such thing (a picture has no source, Gallery edits no PDF)
//   too-large          past a bound of the panel's (EMBED_LIMITS) or a picture's own (previewLimit)
//   encoding           a text not in UTF-8: shown read only (a snapshot takes UTF-8 alone)
//   not-in-embed       Gallery does it, the panel does not (a PDF, a table's grid, a plain page as it renders), or not yet
//                      (EMBED_BUILT: a part of the embed not built so far)
//   blocks-in-gallery  the panel edits its source; editing it by its blocks is Gallery's own page's
//   host-owned         the host keeps it (notes: the panel gives quotes, the host keeps what is said of them)
//   read-only-source   what holds it is never written (a snapshot: a delivered version); its `actions` copy (edit a copy) and
//                      apply (apply it to the workspace)
//   grant              the host's grant of the panel does not give it (GRANTED_BY)
//   old-version        the panel shows a version that is not the current one
//   runtime            what shows the panel cannot do it (no channel of messages: nothing located, quoted or saved; a host that
//                      does not save: nothing edited)
//
// The effective abilities (effective) are an intersection, its layers in this order, the first that refuses an action saying why:
// the format's (formatAbilities: the file's kind, its size, its encoding), the source's (the provider: a snapshot, a host's buffer
// or a file of Gallery's), the grant's, the version's, the runtime's. Besides the actions an answer says the views it shows
// (of host-quote.mjs QUOTE_VIEWS, the first the one it opens in), what a place and a quote may be by (`by`: { locate, quote }), and its `limits`: what
// is refused of an action that is possible (Markdown past 2 MB shown as its source alone, a table's grid, a page as it renders,
// editing by blocks), each { action, view, no, words, actions }.
//
// By the kind of file (the plan's table; sizes are UTF-8 bytes, a size exactly at a bound in the lower tier):
//   Markdown            rendered and source up to 2 MB, past it source alone; located by line, heading, offset (and block where
//                       rendered; past 2 MB by line and offset alone); quoted by the selection or whole; edited as its source up to
//                       2 MB (blocks-in-gallery)
//   text, code, config  its source (the text surface); located by line, offset; quoted by the selection; edited up to 2 MB
//   CSV, TSV, JSONL     its raw lines; located by line and record; quoted with the record; edited raw up to 2 MB, its grid not-in-embed
//   Gallery and plain HTML  its source alone (rendered not-in-embed); edited as its source up to 2 MB; a Gallery document's export
//                       Gallery's (not-in-embed)
//   every text          shown whole up to 2 MB, read only a window at a time up to 20 MB, past it too-large (copy-reference,
//                       open-externally); notes host-owned
//   a picture           shown whole and quoted whole, within its row's limits; nothing else
//   a PDF, a sound, a video, a file of bytes (a workbook)   not-in-embed; never edited
//   an old Gallery document, a file of no kind   not-in-embed, and of no kind nothing
// A snapshot is never edited (read-only-source), and takes UTF-8 alone; a host's buffer holds text alone (a picture there: format).

/** The actions a panel may be asked for, in the order an answer lists them. */
export const HOST_ACTIONS = Object.freeze(["view", "source", "locate", "quote", "annotate", "edit", "export"]);
/** Why an action is refused: the reasons' codes. */
export const HOST_REASONS = Object.freeze(["format", "too-large", "encoding", "not-in-embed", "blocks-in-gallery", "host-owned", "read-only-source", "grant", "old-version", "runtime"]);
/** What may be done instead of an action refused (a page's buttons, a host's offers): the embed's actions and ways back. */
export const NO_ACTIONS = Object.freeze(["copy", "apply", "open-in-gallery", "open-externally", "copy-reference", "request-grant", "open-version"]);
/**
 * The actions a host's grant gives: src/server/host-grants.mjs GRANT_ACTIONS written again here (a page loads this module, never
 * the server's), tests/unit/host-capabilities.mjs holding the two alike.
 */
export const GRANT_NAMES = Object.freeze(["view", "quote", "edit", "export", "commit"]);
/** Which of a grant's actions each action needs: null, none (notes are the host's own, whatever it grants). */
export const GRANTED_BY = Object.freeze({ view: "view", source: "view", locate: "view", quote: "quote", annotate: null, edit: "edit", export: "export" });
/** How a panel speaks with its host: a frame's window, a port the host handed it, or nothing (no message goes either way). */
export const RUNTIME_TRANSPORTS = Object.freeze(["frame", "port", "none"]);
/** The versions a panel may show: the current one, or another (an earlier one). */
export const VERSION_STATES = Object.freeze(["current", "old"]);
/**
 * The panel's bounds of a text, in UTF-8 bytes: `edit` it edits and shows whole up to (and Markdown renders up to, the folders'
 * own bound: its row's limits.edit), `window` it shows read only, a window of lines at a time, up to; past it too-large.
 */
export const EMBED_LIMITS = Object.freeze({ edit: 2_000_000, window: TEXT_LIMITED_LIMIT });

// The kinds a row is of, as the panel takes it: a text in four ways, a picture, a file the panel does not show.
const TEXTS = Object.freeze(["markdown", "text", "records", "page"]);
function shapeOf(kind, row) {
  if (kind === "preview") return row.viewer === "image" ? "picture" : "media";
  if (kind !== "format") return "none";
  if (row.binary) return "bytes";
  if (row.match?.layout) return "legacy";
  if (row.engine === "markdown") return "markdown";
  if (row.family === "table") return "records";
  if (row.family === "text") return "text";
  return "page"; // a page of HTML, Gallery's or a plain one: its source alone
}
// A text's views, what it is located and quoted by, and the view of it Gallery has and the panel not (`apart`).
const TEXT_WAYS = Object.freeze({
  markdown: { views: ["rendered", "source"], locate: ["line", "heading", "offset", "block"], quote: ["selection", "whole"], apart: null },
  text: { views: ["source"], locate: ["line", "offset"], quote: ["selection"], apart: null },
  records: { views: ["raw"], locate: ["line", "record"], quote: ["selection", "record"], apart: "table" },
  page: { views: ["source"], locate: ["line", "offset"], quote: ["selection"], apart: "rendered" },
});
// What each source holds: a snapshot and a file any text and a picture, a host's buffer text alone.
const HOLDS = Object.freeze({ snapshot: [...TEXTS, "picture"], buffer: TEXTS, file: [...TEXTS, "picture"] });
const shownRows = (shapes) => Object.freeze([...FORMATS.map((row) => ["format", row]), ...PREVIEWS.map((row) => ["preview", row])].filter(([kind, row]) => shapes.includes(shapeOf(kind, row))).map(([, row]) => row.id));

/**
 * What the embed does once all its parts are built: by source, the formats (rows' ids) its panels show; `edit` the sources whose
 * panels edit.
 */
export const EMBED_PLANNED = Object.freeze({
  snapshot: shownRows(HOLDS.snapshot),
  buffer: shownRows(HOLDS.buffer),
  file: shownRows(HOLDS.file),
  edit: Object.freeze(["buffer", "file"]),
});
/**
 * What the embed does today, of EMBED_PLANNED: a snapshot of every kind it plans (its texts and a picture: src/core/snapshots.mjs
 * SNAPSHOT_FORMATS is made of this line, which tests/unit/host-capabilities.mjs holds the two to), a host's buffer of Markdown
 * (src/server/buffer-store.mjs), edited as its source on the text surface (the embed's text page, src/editor/page/embed-text.mjs:
 * its saves the host's to take), and a file Gallery opens (src/server/embed-file.mjs) of a text it edits as text (a Markdown's
 * source, a CSV's or a JSONL's raw lines, a plain text, a code file, a JSON, a YAML, a LaTeX file), its saves the DocumentService's;
 * a page of HTML (its blocks Gallery's own page's) and a picture by itself are not built for a file. A part of the embed that is
 * built adds its line here (a buffer's other formats, the sources that edit), so that what a host is told is what a panel does; an
 * action of a part not built is not-in-embed.
 */
export const EMBED_BUILT = Object.freeze({
  snapshot: EMBED_PLANNED.snapshot,
  buffer: Object.freeze(["markdown"]),
  file: shownRows(["markdown", "text", "records"]),
  edit: Object.freeze(["buffer", "file"]),
});

// ---------- the words ----------
const megabytes = (bytes) => `${Math.round(bytes / 100_000) / 10} MB`;
// The words of a refusal, by what it says: each a whole sentence of the UI's (t()), a size filled in.
const WORDS = {
  "format": () => t("这种文件没有这一项"),
  "format-source": () => t("这种文件没有源码可看"),
  "format-edit": () => t("这种文件不能在这里编辑"),
  "format-buffer": () => t("宿主的缓冲区只放文字，放不了这种文件"),
  "large-show": (most) => t("文件超过 {0}，这里显示不了", megabytes(most)),
  "large-rendered": (most) => t("文件超过 {0}，这里只显示原文", megabytes(most)),
  "large-edit": (most) => t("文件超过 {0}，这里只能看，不能编辑", megabytes(most)),
  "large-picture": () => t("图片太大，这里显示不了"),
  "encoding-edit": () => t("文件不是 UTF-8 编码，这里只能看"),
  "encoding-snapshot": () => t("快照只收 UTF-8 编码的文字，这份显示不了"),
  "embed": () => t("这种文件在嵌入面板里看不了，请在 Gallery 里打开"),
  "embed-table": () => t("表格视图请在 Gallery 里看"),
  "embed-rendered": () => t("网页渲染出来的样子请在 Gallery 里看"),
  "embed-export": () => t("导出请在 Gallery 里做"),
  "embed-built": () => t("嵌入面板还做不了这一项"),
  "blocks": () => t("这里改的是源码；要按块编辑，请在 Gallery 里打开"),
  "host-owned": () => t("批注由宿主自己保存，这个面板只给引用"),
  "read-only": () => t("这是交付的快照，只能看；可以编辑副本，或者应用到工作区"),
  "grant": () => t("宿主没有授权这一项"),
  "old-version": () => t("这不是当前版本，只能看"),
  "runtime": () => t("宿主和这个面板之间没有消息通道，这一项做不了"),
  "runtime-edit": () => t("宿主不支持保存，这里只能看"),
};
// A refusal: reason `no`, its words `say` (a key of WORDS, its value `most`), what may be done instead.
const refused = (no, say, { most, actions = [] } = {}) => ({ no, words: WORDS[say](most), actions: [...actions] });
// One answer's value for several actions, each its own object (an answer is plain data: none shares a part with another).
const copyOf = (value) => (value === true ? true : { ...value, actions: [...value.actions] });
const speak = (lang, run) => (Object.hasOwn(LANGUAGES, lang ?? "") ? inLanguage(lang, run) : run());
const utf8 = (encoding) => encoding === undefined || encoding === null || /^utf-?8$/i.test(String(encoding));
// Whether Gallery's own page edits a file of row `row` of `size` bytes (where the panel cannot, Gallery may: open it there).
const galleryEdits = (row, size) => row.planner === "data" || (row.planner === "text" && row.textEdit ? size <= TEXT_EDIT_LIMIT : size <= (row.limits?.edit ?? row.limits?.words ?? -1));

// ---------- the file ----------
/**
 * The kind of a file named `name` (fileKindOf: { kind: "format" | "preview" | "unknown", row }), or of format `format` (a row's id
 * of FORMATS or PREVIEWS: what the host says it is, held to name it when both are given; a Gallery document's .html, which no name
 * alone tells), or null when `format` is no row's or does not name the file.
 */
export function fileKind({ name, format } = {}) {
  if (format === undefined || format === null) return name === undefined ? null : fileKindOf(String(name));
  const row = formatById(format) ?? previewById(format);
  if (!row) return null;
  const kind = FORMATS.includes(row) ? "format" : "preview";
  if (name !== undefined && !rowNamed(row, String(name))) return null;
  return { kind, row };
}

// The format's abilities, unworded rules made words: { shape, views, actions, limits, by } of a file of kind `found`.
function formatLayer(found, { name = "", size = 0, width = 0, height = 0, encoding } = {}) {
  const { kind, row } = found;
  const shape = shapeOf(kind, row);
  const actions = {};
  const limits = [];
  const by = { locate: [], quote: [] };
  let views = [];
  const each = (names, value) => { for (const action of names) actions[action] = copyOf(value); };
  if (TEXTS.includes(shape)) {
    const ways = TEXT_WAYS[shape];
    if (size > EMBED_LIMITS.window) each(["view", "source", "locate", "quote"], refused("too-large", "large-show", { most: EMBED_LIMITS.window, actions: ["copy-reference", "open-externally"] }));
    else {
      each(["view", "source", "locate", "quote"], true);
      views = [...ways.views];
      by.locate = [...ways.locate];
      by.quote = [...ways.quote];
      // Markdown renders within the folders' own bound (its row's), past it shown as its source alone.
      const rendered = row.limits?.edit ?? EMBED_LIMITS.edit;
      if (shape === "markdown" && size > rendered) {
        views = views.filter((view) => view !== "rendered");
        by.locate = by.locate.filter((place) => place !== "block");
        limits.push({ action: "view", view: "rendered", ...refused("too-large", "large-rendered", { most: rendered }) });
      }
      // Past 2 MB a panel shows a window of the lines at a time (src/server/embed-window.mjs): no outline is made of them, so the
      // reader is put at a line or an offset alone (no heading's, no block's).
      if (size > EMBED_LIMITS.edit) by.locate = by.locate.filter((place) => place === "line" || place === "offset" || place === "record");
      if (ways.apart) limits.push({ action: "view", view: ways.apart, ...refused("not-in-embed", ways.apart === "table" ? "embed-table" : "embed-rendered", { actions: ["open-in-gallery"] }) });
    }
    actions.annotate = refused("host-owned", "host-owned");
    actions.edit = size > EMBED_LIMITS.edit ? refused("too-large", "large-edit", { most: EMBED_LIMITS.edit, actions: [galleryEdits(row, size) ? "open-in-gallery" : "open-externally"] })
      : !utf8(encoding) ? refused("encoding", "encoding-edit", { actions: ["open-externally"] })
      : true;
    if (shape === "markdown") limits.push({ action: "edit", view: "rendered", ...refused("blocks-in-gallery", "blocks", { actions: ["open-in-gallery"] }) });
    // Gallery exports a Gallery document (an offline file of it): the panel does not.
    actions.export = row.engine === "html" ? refused("not-in-embed", "embed-export", { actions: ["open-in-gallery"] }) : refused("format", "format");
  } else if (shape === "picture") {
    const tooLarge = previewLimit(row, { name, size, width, height });
    each(["view", "quote"], tooLarge ? refused("too-large", "large-picture", { actions: ["open-externally"] }) : true);
    if (!tooLarge) [views, by.quote] = [["image"], ["image"]];
    actions.source = refused("format", "format-source");
    each(["locate", "annotate", "export"], refused("format", "format"));
    actions.edit = refused("format", "format-edit");
  } else if (shape === "none") {
    each(HOST_ACTIONS, refused("format", "format"));
    actions.source = refused("format", "format-source");
    actions.edit = refused("format", "format-edit");
  } else {
    // A PDF, a sound, a video, a file of bytes: Gallery's own viewers show it, the panel none; an old Gallery document so too.
    const away = shape === "legacy" ? ["open-in-gallery"] : ["open-in-gallery", "open-externally"];
    each(["view", "locate", "quote"], refused("not-in-embed", "embed", { actions: away }));
    actions.source = refused("format", "format-source");
    each(["annotate", "export"], refused("format", "format"));
    actions.edit = refused("format", "format-edit");
  }
  return { shape, views, actions, limits, by };
}

// The source's: what `provider` holds of a file of `shape` (row `row`), and what it does today (`built`).
function sourceLayer(provider, shape, row, { encoding }, built) {
  const actions = {};
  const all = (value) => { for (const action of HOST_ACTIONS) actions[action] = copyOf(value); };
  if (!HOLDS[provider].includes(shape)) {
    // Only a picture comes here refused by its source alone (every other the format refuses first): a buffer is text.
    all(refused("format", provider === "buffer" ? "format-buffer" : "format"));
    return actions;
  }
  if (!built[provider]?.includes(row.id)) {
    all(refused("not-in-embed", "embed-built", { actions: provider === "file" ? ["open-in-gallery"] : [] }));
    return actions;
  }
  if (provider === "snapshot" && !utf8(encoding)) for (const action of ["view", "source", "locate", "quote"]) actions[action] = refused("encoding", "encoding-snapshot");
  // (A snapshot's ways on: a copy where a host's buffer holds its format, an apply where a file of it is written in the embed; past
  // 2 MB its format refuses edit first, too-large, and names neither.)
  actions.edit = provider === "snapshot" ? refused("read-only-source", "read-only", { actions: [...(built.buffer?.includes(row.id) ? ["copy"] : []), ...(built.file?.includes(row.id) ? ["apply"] : [])] })
    : built.edit?.includes(provider) ? true
    : refused("not-in-embed", "embed-built", { actions: provider === "file" ? ["open-in-gallery"] : [] });
  return actions;
}

// The actions of a host's grant (a list of GRANT_NAMES, or a grant whose `actions` is one), or null for none given.
const grantActions = (grant) => (Array.isArray(grant) ? grant : Array.isArray(grant?.actions) ? grant.actions : null);

function grantLayer(grant) {
  const given = grantActions(grant);
  const actions = {};
  if (!given) return actions;
  for (const action of HOST_ACTIONS) if (GRANTED_BY[action] && !given.includes(GRANTED_BY[action])) actions[action] = refused("grant", "grant", { actions: ["request-grant"] });
  return actions;
}

const versionLayer = (version) => (version === "old" ? { edit: refused("old-version", "old-version", { actions: ["open-version"] }) } : {});

function runtimeLayer(runtime) {
  const actions = {};
  if (!runtime || typeof runtime !== "object") return actions;
  if (runtime.transport === "none") {
    for (const action of ["locate", "quote"]) actions[action] = refused("runtime", "runtime");
    actions.edit = refused("runtime", "runtime");
  } else if (Array.isArray(runtime.features) && !runtime.features.includes("save")) actions.edit = refused("runtime", "runtime-edit");
  return actions;
}

// The layers made one: each action the first refusal of `layers`, else true; the views, places and quotes of an action that stands,
// the limits of one that stands.
function intersect(own, layers) {
  const actions = {};
  for (const action of HOST_ACTIONS) actions[action] = layers.map((layer) => layer[action] ?? true).find((value) => value !== true) ?? true;
  return {
    views: actions.view === true ? [...own.views] : [],
    actions,
    limits: own.limits.filter((limit) => actions[limit.action] === true),
    by: { locate: actions.locate === true ? [...own.by.locate] : [], quote: actions.quote === true ? [...own.by.quote] : [] },
  };
}

/**
 * What the panel can do with a file by its kind alone, whatever holds it: { kind ("format", "preview", "unknown"), format (its row's
 * id, null for none), label, views, actions, limits, by } (above), or null when `format` is no row's or does not name the file.
 * `name` the file's name or path, `format` a row's id (for a file no name tells: a Gallery document's .html), `size` its bytes,
 * `width` and `height` a picture's (from its head), `encoding` a text's when known (another than UTF-8 edits nothing), `lang` the
 * words' language ("zh" or "en"; the UI's by default).
 */
export function formatAbilities({ name, format, size = 0, width = 0, height = 0, encoding, lang } = {}) {
  const found = fileKind({ name, format });
  if (!found) return null;
  return speak(lang, () => {
    const own = formatLayer(found, { name: name ?? "", size, width, height, encoding });
    return { kind: found.kind, format: found.row?.id ?? null, label: found.row?.label ?? null, ...intersect(own, [own.actions]) };
  });
}

/**
 * What a panel of `provider`'s ("snapshot", "buffer", "file") can do with a file: the format's abilities (formatAbilities, its
 * facts the same) ∩ the source's ∩ `grant`'s (a list of GRANT_NAMES, or a grant with its `actions`; none given: not asked) ∩
 * `version`'s ("current", the default, or "old") ∩ `runtime`'s ({ transport, features }: transport "none" no messages, features
 * without "save" no saving; none given: not asked), the first layer that refuses an action saying why. `built` what the embed does
 * (EMBED_BUILT by default; EMBED_PLANNED once all its parts are). { kind, format, label, provider, views, actions, limits, by }, or
 * null as formatAbilities.
 */
export function effective({ name, format, size = 0, width = 0, height = 0, encoding, provider, grant, version = "current", runtime, lang, built = EMBED_BUILT } = {}) {
  if (!QUOTE_PROVIDERS.includes(provider)) throw new TypeError(`effective: a provider of ${QUOTE_PROVIDERS.join(", ")}, not ${String(provider).slice(0, 40)}`);
  const found = fileKind({ name, format });
  if (!found) return null;
  return speak(lang, () => {
    const own = formatLayer(found, { name: name ?? "", size, width, height, encoding });
    const layers = [own.actions, sourceLayer(provider, own.shape, found.row ?? {}, { encoding }, built), grantLayer(grant), versionLayer(version), runtimeLayer(runtime)];
    return { kind: found.kind, format: found.row?.id ?? null, label: found.row?.label ?? null, provider, ...intersect(own, layers) };
  });
}

// ---------- a host's request ----------
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const words = (value, most) => typeof value === "string" && value.length > 0 && value.length <= most && !/[\u0000-\u001f\u007f]/.test(value);

/** What is wrong with a host's supports request `body` (supportsAnswer's), as "field: why", or null for nothing. */
export function supportsProblem(body) {
  if (!plain(body)) return "a request of JSON's object";
  if (!words(body.name, 1024)) return "name: the file's name or path, 1 to 1024 characters, no control character";
  if (!count(body.size)) return "size: the file's bytes, a whole number from 0";
  if (body.format !== undefined && (typeof body.format !== "string" || !fileKind({ name: body.name, format: body.format }))) return "format: a format's id that names the file";
  if (body.provider !== undefined && !QUOTE_PROVIDERS.includes(body.provider)) return `provider: one of ${QUOTE_PROVIDERS.join(", ")}`;
  if (body.grant !== undefined) {
    const given = grantActions(body.grant);
    if (!given || given.length > 16 || given.some((action) => !GRANT_NAMES.includes(action))) return `grant: its actions, of ${GRANT_NAMES.join(", ")}`;
    const of = plain(body.grant) ? body.grant.doc?.provider : undefined;
    if (of !== undefined && !QUOTE_PROVIDERS.includes(of)) return `grant: its document's provider one of ${QUOTE_PROVIDERS.join(", ")}`;
    if (of !== undefined && body.provider !== undefined && of !== body.provider) return "provider: another than the grant's document's";
  }
  if (body.version !== undefined && !VERSION_STATES.includes(body.version)) return `version: ${VERSION_STATES.join(" or ")}`;
  if (body.runtime !== undefined) {
    if (!plain(body.runtime)) return "runtime: an object";
    if (body.runtime.transport !== undefined && !RUNTIME_TRANSPORTS.includes(body.runtime.transport)) return `runtime.transport: one of ${RUNTIME_TRANSPORTS.join(", ")}`;
    if (body.runtime.features !== undefined && (!Array.isArray(body.runtime.features) || body.runtime.features.length > 64 || body.runtime.features.some((feature) => !words(feature, 64)))) return "runtime.features: at most 64 names";
  }
  for (const field of ["width", "height"]) if (body[field] !== undefined && !count(body[field])) return `${field}: a picture's pixels, a whole number from 0`;
  if (body.encoding !== undefined && body.encoding !== null && !words(body.encoding, 40)) return "encoding: an encoding's name";
  if (body.lang !== undefined && !Object.hasOwn(LANGUAGES, body.lang)) return `lang: ${Object.keys(LANGUAGES).join(" or ")}`;
  return null;
}

/**
 * The answer of a host's supports request (POST /__gallery/host/v2/supports, `gallery host supports <file>`): `body` { name, size,
 * format?, provider?, grant?, version?, runtime?, width?, height?, encoding?, lang? } as effective takes them (a grant's document's
 * provider is the provider when none is given), untrusted (supportsProblem). { ok: true, name, size, kind, format, label, answers:
 * { <provider>: { views, actions, limits, by } } } (the provider asked for, or all three), plain data a JSON answer carries as it
 * is; { ok: false, reason: "shape", problem } for a request of another shape. `built` as effective's.
 */
export function supportsAnswer(body, { built = EMBED_BUILT } = {}) {
  const problem = supportsProblem(body);
  if (problem) return { ok: false, reason: "shape", problem };
  const provider = body.provider ?? (plain(body.grant) ? body.grant.doc?.provider : undefined);
  const facts = { name: body.name, format: body.format, size: body.size, width: body.width ?? 0, height: body.height ?? 0, encoding: body.encoding ?? undefined, grant: body.grant, version: body.version, runtime: body.runtime, lang: body.lang, built };
  const answers = {};
  let head = null;
  for (const each of provider ? [provider] : QUOTE_PROVIDERS) {
    const { kind, format, label, views, actions, limits, by } = effective({ ...facts, provider: each });
    head = { kind, format, label };
    answers[each] = { views, actions, limits, by };
  }
  return { ok: true, name: body.name, size: body.size, ...head, answers };
}


/**
 * What of a file's own bytes a supports request wants before it can be answered: "picture" (its pixels: `width` and `height`, from
 * the head of the file) for a picture, "text" (its encoding: `encoding`) for a text of any of the four ways, null for the rest, and
 * for a file no kind is named by. For a program that has the file (`gallery host supports`); a host sends the facts itself.
 */
export function readsFor(name) {
  const found = fileKind({ name });
  if (!found?.row) return null;
  const shape = shapeOf(found.kind, found.row);
  return shape === "picture" ? "picture" : TEXTS.includes(shape) ? "text" : null;
}
