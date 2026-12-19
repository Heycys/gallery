import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SNAPSHOT_FORMATS } from "../../src/core/snapshots.mjs";
import { GRANT_ACTIONS } from "../../src/server/host-grants.mjs";
import { FORMATS, PREVIEWS, formatById } from "../../src/shared/format-rows.mjs";
import {
  EMBED_BUILT, EMBED_LIMITS, EMBED_PLANNED, GRANTED_BY, GRANT_NAMES, HOST_ACTIONS, HOST_REASONS, NO_ACTIONS, RUNTIME_TRANSPORTS, VERSION_STATES,
  effective, fileKind, formatAbilities, supportsAnswer, supportsProblem,
} from "../../src/shared/host-capabilities.mjs";
import { QUOTE_PROVIDERS, QUOTE_VIEWS } from "../../src/shared/host-quote.mjs";
import { inLanguage, language } from "../../src/shared/i18n/index.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// What a host may do with a file in an embedded panel (src/shared/host-capabilities.mjs; docs/folders.md "What a panel can do"):
// every row of FORMATS and PREVIEWS under each source has an answer, each action true or a reason of the table with its words in
// both languages; a snapshot and a preview never edit; the bounds of Markdown (2 MB) and of a text (2 MB, 20 MB) and a picture's;
// a grant without an action, a version not the current one, a runtime with no channel or no saving each refuse what they should,
// the first layer that refuses saying why; what the embed does today (a snapshot of Markdown alone) told apart from what it will;
// a host's request checked and answered as plain data.

const HAN = /[一-鿿]/;
const MB = 1_000_000;
const planned = (facts) => effective({ ...facts, built: EMBED_PLANNED });
const rows = [...FORMATS.map((row) => ({ row, kind: "format" })), ...PREVIEWS.map((row) => ({ row, kind: "preview" }))];
// A name of a row's (its first extension; an old document's doc.html, which only its format names).
const nameOf = (row) => row.match.extensions?.[0] ? `docs/sample${row.match.extensions[0]}` : row.match.names?.[0] ?? null;
const reasonOf = (value) => (value === true ? true : value.no);

// Every refusal of an answer: its reason one of the table's, its words a sentence of the language asked, what may be done instead
// of the actions there are, none shared with another refusal (plain data).
function checkAnswer(answer, lang, where) {
  assert.deepEqual(Object.keys(answer.actions), [...HOST_ACTIONS], `${where}: every action answered, in order`);
  const seen = new Set();
  const check = (value, what) => {
    if (value === true) return;
    assert.ok(HOST_REASONS.includes(value.no), `${where} ${what}: a reason of the table (${value.no})`);
    assert.equal(typeof value.words, "string", `${where} ${what}: words`);
    assert.ok(value.words.length > 3, `${where} ${what}: words said`);
    assert.equal(HAN.test(value.words), lang === "zh", `${where} ${what}: words in ${lang} (${value.words})`);
    assert.ok(Array.isArray(value.actions) && value.actions.every((action) => NO_ACTIONS.includes(action)), `${where} ${what}: what may be done instead, of NO_ACTIONS`);
    assert.ok(!seen.has(value) && !seen.has(value.actions), `${where} ${what}: its own object`);
    seen.add(value).add(value.actions);
  };
  for (const action of HOST_ACTIONS) check(answer.actions[action], action);
  for (const limit of answer.limits) {
    assert.ok(HOST_ACTIONS.includes(limit.action) && answer.actions[limit.action] === true, `${where}: a limit of an action that stands (${limit.action})`);
    check(limit, `limit of ${limit.action}`);
  }
  assert.ok(answer.views.every((view) => QUOTE_VIEWS.includes(view)), `${where}: views of QUOTE_VIEWS`);
  assert.equal(answer.views.length > 0, answer.actions.view === true, `${where}: views when it shows`);
  if (answer.actions.locate !== true) assert.deepEqual(answer.by.locate, [], `${where}: no place without locate`);
  if (answer.actions.quote !== true) assert.deepEqual(answer.by.quote, [], `${where}: no quote without quote`);
  assert.deepEqual(JSON.parse(JSON.stringify(answer)), answer, `${where}: plain data`);
}

// ---------- the tables ----------
assert.equal(new Set(rows.map(({ row }) => row.id)).size, rows.length, "a row's id is FORMATS' or PREVIEWS', never both");
assert.deepEqual([...HOST_ACTIONS], ["view", "source", "locate", "quote", "annotate", "edit", "export"]);
assert.deepEqual([...HOST_REASONS], ["format", "too-large", "encoding", "not-in-embed", "blocks-in-gallery", "host-owned", "read-only-source", "grant", "old-version", "runtime"]);
assert.deepEqual(Object.keys(GRANTED_BY), [...HOST_ACTIONS], "each action says the grant it needs");
assert.ok(Object.values(GRANTED_BY).every((name) => name === null || GRANT_NAMES.includes(name)));
assert.equal(EMBED_LIMITS.edit, 2 * MB);
assert.equal(EMBED_LIMITS.window, 20 * MB);
assert.equal(formatById("markdown").limits.edit, 2 * MB, "Markdown renders within the folders' own bound");
// The server's grants give the actions the table asks for: GRANT_NAMES is their list written again in src/shared/ (a page loads
// the table; the server's module it is not).
assert.deepEqual([...GRANT_NAMES], [...GRANT_ACTIONS], "GRANT_NAMES are the server's grants' actions");
// Made of the rows: no extension, no file name written in the module.
const source = fs.readFileSync(path.join(projectRoot, "src", "shared", "host-capabilities.mjs"), "utf8");
assert.deepEqual(source.match(/["'`]\.[a-z0-9]{1,6}["'`]/gi) ?? [], [], "host-capabilities names no extension: the rows do");
// What is built is of what is planned; a snapshot today takes what the snapshots' check takes.
assert.deepEqual([...EMBED_BUILT.snapshot].sort(), Object.keys(SNAPSHOT_FORMATS).sort(), "a snapshot today: the formats src/core/snapshots.mjs takes (made of this line)");
for (const key of [...QUOTE_PROVIDERS, "edit"]) assert.ok(EMBED_BUILT[key].every((id) => EMBED_PLANNED[key].includes(id)), `built ${key} is of planned`);
assert.deepEqual([...EMBED_PLANNED.edit], ["buffer", "file"]);
assert.ok(!EMBED_PLANNED.buffer.includes("image") && EMBED_PLANNED.snapshot.includes("image") && EMBED_PLANNED.file.includes("image"), "a buffer holds text alone");
for (const id of ["pdf", "audio", "video", "gallery-legacy"]) assert.ok(QUOTE_PROVIDERS.every((provider) => !EMBED_PLANNED[provider].includes(id)), `${id}: in no panel`);

// ---------- every row, every source ----------
for (const lang of ["zh", "en"]) {
  for (const { row } of rows) {
    for (const size of [0, 1000, 2 * MB + 1, 20 * MB + 1]) {
      const own = formatAbilities({ format: row.id, size, lang });
      checkAnswer(own, lang, `${row.id} ${size}`);
      for (const built of [EMBED_BUILT, EMBED_PLANNED]) for (const provider of QUOTE_PROVIDERS) {
        const where = `${row.id} ${size} ${provider} ${built === EMBED_BUILT ? "today" : "planned"}`;
        const answer = effective({ format: row.id, size, provider, lang, built });
        checkAnswer(answer, lang, where);
        assert.equal(answer.provider, provider);
        // Never more than the format's own.
        for (const action of HOST_ACTIONS) if (own.actions[action] !== true) assert.deepEqual(answer.actions[action], own.actions[action], `${where} ${action}: the format refuses first`);
        assert.ok(answer.views.every((view) => own.views.includes(view)), `${where}: views of the format's`);
        // A snapshot is never edited; a preview never.
        if (provider === "snapshot") assert.notEqual(answer.actions.edit, true, `${where}: a snapshot never edits`);
        if (PREVIEWS.includes(row) || row.binary) assert.equal(reasonOf(answer.actions.edit), "format", `${where}: a preview never edits`);
        if (PREVIEWS.includes(row) ? row.viewer !== "image" : row.binary) assert.equal(reasonOf(answer.actions.view), "not-in-embed", `${where}: not in the panel`);
        if (!built[provider].includes(row.id) && own.actions.view === true && !(provider === "buffer" && row.viewer === "image")) {
          assert.ok(HOST_ACTIONS.every((action) => own.actions[action] !== true || reasonOf(answer.actions[action]) === "not-in-embed"), `${where}: a part not built is not-in-embed`);
        }
      }
    }
  }
}
// A file of no kind: nothing.
const none = formatAbilities({ name: "plain/a.unknownkind", size: 10 });
assert.equal(none.kind, "unknown");
assert.equal(none.format, null);
assert.ok(HOST_ACTIONS.every((action) => reasonOf(none.actions[action]) === "format"));
assert.deepEqual(none.views, []);
// A format that does not name the file, or of no row: no answer.
assert.equal(formatAbilities({ name: "a.md", format: "csv" }), null);
assert.equal(formatAbilities({ name: "a.md", format: "nothing" }), null);
assert.equal(fileKind({ name: "page.html", format: "gallery-html" }).row.id, "gallery-html", "a Gallery document's .html, by the host's word");
assert.equal(fileKind({ name: "page.html" }).row.id, "web-html", "an .html by its name alone a plain page");
assert.equal(fileKind({ name: "src/app.ts" }).row.id, "code", "a .ts is code, never a video's");
assert.throws(() => effective({ name: "a.md", size: 1 }), /provider/, "effective takes a provider");

// ---------- Markdown: 2 MB ----------
inLanguage("zh", () => {
  const at = planned({ name: "docs/report.md", size: 2 * MB, provider: "file" });
  assert.deepEqual(at.views, ["rendered", "source"]);
  assert.deepEqual(at.by.locate, ["line", "heading", "offset", "block"]);
  assert.deepEqual(at.by.quote, ["selection", "whole"]);
  assert.equal(at.actions.edit, true, "Markdown of 2 MB edits as its source");
  assert.deepEqual(at.limits.map(({ action, view, no, actions }) => ({ action, view, no, actions })), [{ action: "edit", view: "rendered", no: "blocks-in-gallery", actions: ["open-in-gallery"] }], "its blocks edited in Gallery");
  assert.equal(at.actions.annotate.no, "host-owned");
  assert.equal(at.actions.export.no, "format", "a Markdown file is no document Gallery exports");
  const past = planned({ name: "docs/report.md", size: 2 * MB + 1, provider: "file" });
  assert.deepEqual(past.views, ["source"], "past 2 MB its source alone");
  assert.deepEqual(past.by.locate, ["line", "offset"], "past 2 MB a window of its lines at a time: no heading's place");
  assert.equal(past.actions.view, true);
  assert.equal(past.actions.edit.no, "too-large");
  assert.equal(past.actions.edit.words, "文件超过 2 MB，这里只能看，不能编辑");
  assert.deepEqual(past.actions.edit.actions, ["open-externally"], "Gallery edits no Markdown past 2 MB either");
  assert.deepEqual(past.limits.map(({ action, view, no }) => ({ action, view, no })), [{ action: "view", view: "rendered", no: "too-large" }]);
  assert.equal(past.limits[0].words, "文件超过 2 MB，这里只显示原文");
  const window = planned({ name: "docs/report.md", size: 20 * MB, provider: "snapshot" });
  assert.equal(window.actions.view, true, "a snapshot of 20 MB shown");
  const beyond = planned({ name: "docs/report.md", size: 20 * MB + 1, provider: "snapshot" });
  for (const action of ["view", "source", "locate", "quote"]) assert.equal(beyond.actions[action].no, "too-large", `past 20 MB: ${action}`);
  assert.deepEqual(beyond.actions.view.actions, ["copy-reference", "open-externally"]);
  assert.equal(beyond.actions.view.words, "文件超过 20 MB，这里显示不了");
  assert.deepEqual(beyond.views, []);
  // A snapshot: read only, a copy edited or applied.
  const snap = planned({ name: "docs/report.md", size: 1000, provider: "snapshot" });
  assert.equal(snap.actions.edit.no, "read-only-source");
  assert.deepEqual(snap.actions.edit.actions, ["copy", "apply"]);
  assert.deepEqual(snap.limits, [], "no block's limit of an edit refused");
  assert.deepEqual(effective({ name: "docs/report.md", size: 1000, provider: "snapshot" }).actions, snap.actions, "a snapshot of Markdown: today's as planned");
});

// ---------- text: 2 MB, 20 MB ----------
for (const [name, format] of [["plain/a.txt", "text"], ["config/a.json", "json"], ["config/a.yaml", "yaml"], ["src/app.ts", "code"], ["Dockerfile", "code"]]) {
  for (const provider of ["buffer", "file"]) {
    const at = planned({ name, size: 2 * MB, provider, lang: "zh" });
    assert.equal(at.format, format);
    assert.deepEqual(at.views, ["source"], `${name}: its source`);
    assert.deepEqual(at.by, { locate: ["line", "offset"], quote: ["selection"] });
    assert.equal(at.actions.edit, true, `${name} ${provider}: 2 MB edits`);
    assert.deepEqual(at.limits, []);
    const past = planned({ name, size: 2 * MB + 1, provider, lang: "zh" });
    assert.equal(past.actions.view, true, `${name}: 2 MB to 20 MB shown`);
    assert.equal(past.actions.edit.no, "too-large", `${name}: past 2 MB read only`);
    assert.deepEqual(past.actions.edit.actions, ["open-in-gallery"], "Gallery's own page edits it up to 20 MB");
    assert.equal(planned({ name, size: 20 * MB, provider }).actions.view, true, `${name}: 20 MB shown`);
    const beyond = planned({ name, size: 20 * MB + 1, provider, lang: "zh" });
    assert.equal(beyond.actions.view.no, "too-large", `${name}: past 20 MB too large`);
    assert.equal(beyond.actions.edit.no, "too-large");
    assert.deepEqual(beyond.actions.edit.actions, ["open-externally"]);
  }
}
// A text not in UTF-8: read only; a snapshot takes none.
const gbk = planned({ name: "plain/a.txt", size: 10, provider: "file", encoding: "gb18030", lang: "zh" });
assert.equal(gbk.actions.view, true);
assert.equal(gbk.actions.edit.no, "encoding");
assert.equal(planned({ name: "plain/a.txt", size: 10, provider: "file", encoding: "UTF-8" }).actions.edit, true, "UTF-8 in any case");
assert.equal(planned({ name: "plain/a.txt", size: 10, provider: "snapshot", encoding: "gb18030" }).actions.view.no, "encoding", "a snapshot is UTF-8");

// ---------- data, HTML, pictures, the rest ----------
for (const name of ["data/a.csv", "data/a.tsv", "data/a.jsonl"]) {
  const data = planned({ name, size: 1000, provider: "file", lang: "en" });
  assert.deepEqual(data.views, ["raw"], `${name}: its raw lines`);
  assert.deepEqual(data.by, { locate: ["line", "record"], quote: ["selection", "record"] });
  assert.equal(data.actions.edit, true);
  assert.deepEqual(data.limits.map(({ action, view, no, actions }) => ({ action, view, no, actions })), [{ action: "view", view: "table", no: "not-in-embed", actions: ["open-in-gallery"] }]);
  assert.equal(data.limits[0].words, "See it as a table in Gallery");
  assert.deepEqual(planned({ name, size: 3 * MB, provider: "file" }).actions.edit.actions, ["open-in-gallery"], "Gallery's table edits it however large");
}
for (const [name, format, exported] of [["site/page.html", undefined, "format"], ["site/page.html", "gallery-html", "not-in-embed"], ["site/page.htm", "gallery-html", "not-in-embed"]]) {
  const page = planned({ name, format, size: 1000, provider: "buffer", lang: "zh" });
  assert.equal(page.format, format ?? "web-html");
  assert.deepEqual(page.views, ["source"], `${page.format}: its source alone`);
  assert.equal(page.actions.edit, true, `${page.format}: its source edits`);
  assert.equal(page.actions.export.no, exported, `${page.format}: export`);
  assert.deepEqual(page.limits.map(({ view, no }) => ({ view, no })), [{ view: "rendered", no: "not-in-embed" }]);
  assert.equal(page.limits[0].words, "网页渲染出来的样子请在 Gallery 里看");
  assert.equal(planned({ name, format, size: 2 * MB + 1, provider: "file" }).actions.edit.no, "too-large");
}
const picture = planned({ name: "docs/chart.png", size: 1000, width: 800, height: 600, provider: "snapshot", lang: "zh" });
assert.deepEqual(picture.views, ["image"]);
assert.deepEqual(picture.by, { locate: [], quote: ["image"] }, "a picture quoted whole");
assert.equal(picture.actions.view, true);
for (const action of ["source", "locate", "annotate", "edit", "export"]) assert.equal(picture.actions[action].no, "format", `a picture: ${action}`);
assert.equal(planned({ name: "docs/chart.png", size: 1000, provider: "buffer" }).actions.view.no, "format", "a buffer holds no picture");
assert.equal(planned({ name: "docs/chart.png", size: 1000, provider: "file" }).actions.view, true);
assert.equal(planned({ name: "docs/chart.png", size: 64 * 1024 * 1024 + 1, provider: "file" }).actions.view.no, "too-large", "a picture past its bytes");
assert.equal(planned({ name: "docs/chart.png", size: 1000, width: 9000, height: 9000, provider: "file" }).actions.quote.no, "too-large", "a picture past its pixels");
assert.equal(planned({ name: "docs/chart.svg", size: 20 * 1024 * 1024 + 1, provider: "file" }).actions.view.no, "too-large", "an SVG past its own bytes");
assert.equal(planned({ name: "docs/chart.svg", size: 20 * 1024 * 1024, width: 9000, height: 9000, provider: "file" }).actions.view, true, "an SVG's pixels no bound");
for (const name of ["docs/paper.pdf", "media/talk.mp3", "media/talk.mp4"]) {
  const away = planned({ name, size: 1000, provider: "file", lang: "zh" });
  assert.equal(away.actions.view.no, "not-in-embed", `${name}: not in the panel`);
  assert.deepEqual(away.actions.view.actions, ["open-in-gallery", "open-externally"]);
  assert.equal(away.actions.view.words, "这种文件在嵌入面板里看不了，请在 Gallery 里打开");
  assert.equal(away.actions.edit.no, "format");
}
const legacy = planned({ format: "gallery-legacy", size: 10, provider: "file" });
assert.equal(legacy.actions.view.no, "not-in-embed");
assert.equal(legacy.actions.edit.no, "format");

// ---------- the grant, the version, the runtime ----------
inLanguage("zh", () => {
  const facts = { name: "docs/report.md", size: 1000, provider: "file" };
  const viewOnly = planned({ ...facts, grant: ["view"] });
  assert.equal(viewOnly.actions.view, true);
  assert.equal(viewOnly.actions.source, true);
  assert.equal(viewOnly.actions.locate, true);
  assert.equal(viewOnly.actions.quote.no, "grant");
  assert.deepEqual(viewOnly.actions.quote.actions, ["request-grant"]);
  assert.equal(viewOnly.actions.quote.words, "宿主没有授权这一项");
  assert.equal(viewOnly.actions.edit.no, "grant", "no edit in the grant: grant");
  assert.equal(viewOnly.actions.annotate.no, "host-owned", "notes are the host's, whatever it grants");
  assert.deepEqual(viewOnly.limits, [], "a limit of an action refused is none");
  assert.deepEqual(viewOnly.by.quote, []);
  const nothing = planned({ ...facts, grant: { actions: ["quote"] } });
  for (const action of ["view", "source", "locate"]) assert.equal(nothing.actions[action].no, "grant", `no view granted: ${action}`);
  assert.deepEqual(nothing.views, []);
  assert.equal(nothing.actions.quote, true);
  assert.equal(planned({ ...facts, grant: ["view", "quote", "edit"] }).actions.edit, true);
  assert.equal(planned({ ...facts, grant: [] }).actions.view.no, "grant");
  // Old: read only, the current one opened.
  const old = planned({ ...facts, version: "old" });
  assert.equal(old.actions.edit.no, "old-version");
  assert.deepEqual(old.actions.edit.actions, ["open-version"]);
  assert.equal(old.actions.quote, true);
  // No channel: nothing located, quoted or saved; a host that does not save: nothing edited.
  const alone = planned({ ...facts, runtime: { transport: "none" } });
  for (const action of ["locate", "quote", "edit"]) assert.equal(alone.actions[action].no, "runtime", `no channel: ${action}`);
  assert.equal(alone.actions.view, true);
  assert.equal(alone.actions.source, true);
  assert.deepEqual(alone.by, { locate: [], quote: [] });
  const unsaved = planned({ ...facts, runtime: { transport: "frame", features: ["quote"] } });
  assert.equal(unsaved.actions.edit.no, "runtime");
  assert.equal(unsaved.actions.edit.words, "宿主不支持保存，这里只能看");
  assert.equal(unsaved.actions.quote, true);
  assert.equal(planned({ ...facts, runtime: { transport: "port", features: ["save"] } }).actions.edit, true);
  assert.equal(planned({ ...facts, runtime: { transport: "port" } }).actions.edit, true, "features not said: not asked");
  // The first layer that refuses says why: format, source, grant, version, runtime.
  const order = [
    [{ ...facts, size: 3 * MB, grant: ["view"], version: "old", runtime: { transport: "none" } }, "too-large"],
    [{ ...facts, provider: "snapshot", grant: ["view"], version: "old", runtime: { transport: "none" } }, "read-only-source"],
    [{ ...facts, grant: ["view"], version: "old", runtime: { transport: "none" } }, "grant"],
    [{ ...facts, version: "old", runtime: { transport: "none" } }, "old-version"],
    [{ ...facts, runtime: { transport: "none" } }, "runtime"],
    [{ ...facts, encoding: "shift_jis", grant: ["view"] }, "encoding"],
  ];
  for (const [given, reason] of order) assert.equal(planned(given).actions.edit.no, reason, `edit: ${reason} first`);
  // Today (H14, src/server/embed-file.mjs): a file's Markdown shown and edited; a page of HTML of a file not (Gallery's own page's).
  const today = effective(facts);
  assert.equal(today.actions.view, true, "a file's panel of a Markdown built");
  assert.equal(today.actions.edit, true, "and it edits");
  const page = effective({ name: "site/page.html", size: 1000, provider: "file" });
  assert.ok(HOST_ACTIONS.filter((action) => action !== "annotate" && action !== "export").every((action) => page.actions[action].no === "not-in-embed"), "a file's page of HTML is not built");
  assert.deepEqual(page.actions.view.actions, ["open-in-gallery"]);
  assert.equal(page.actions.view.words, "嵌入面板还做不了这一项");
  assert.deepEqual(effective({ name: "plain/a.txt", size: 10, provider: "buffer" }).actions.view.actions, [], "a buffer is the host's: nothing to open in Gallery");
  assert.equal(effective({ ...facts, provider: "buffer" }).actions.view, true, "a buffer of Markdown shown today");
  assert.equal(effective({ ...facts, provider: "buffer", grant: ["view", "quote", "edit"] }).actions.edit, true, "its edit built (the embed's text page: its source on the text surface)");
  assert.equal(effective({ ...facts, provider: "buffer", grant: ["view", "quote"] }).actions.edit.no, "grant", "its grant's to give");
  assert.equal(effective({ name: "plain/a.txt", size: 10, provider: "snapshot" }).actions.view, true, "a snapshot of text: built (its source view)");
  assert.equal(effective({ ...facts, provider: "buffer", built: { ...EMBED_PLANNED, edit: ["file"] } }).actions.edit.no, "not-in-embed", "a source that shows and does not edit yet");
});

// ---------- the words in English ----------
inLanguage("en", () => {
  const past = planned({ name: "docs/report.md", size: 2 * MB + 1, provider: "file" });
  assert.equal(past.actions.edit.words, "Larger than 2 MB: read only here");
  assert.equal(past.limits[0].words, "Larger than 2 MB: only its source is shown here");
  assert.equal(planned({ name: "docs/report.md", size: 10, provider: "snapshot" }).actions.edit.words, "This is a delivered snapshot, read only. Edit a copy, or apply it to the workspace");
});
assert.equal(planned({ name: "docs/report.md", size: 10, provider: "snapshot", lang: "en" }).actions.annotate.words, "Notes are kept by the host; this panel gives quotes", "lang says the words' language");
assert.equal(inLanguage("en", () => planned({ name: "docs/report.md", size: 10, provider: "snapshot", lang: "zh" })).actions.annotate.words, "批注由宿主自己保存，这个面板只给引用");

// ---------- a host's request ----------
const asked = supportsAnswer({ name: "docs/report.md", size: 1000, lang: "zh" });
assert.equal(asked.ok, true);
assert.deepEqual(Object.keys(asked).sort(), ["answers", "format", "kind", "label", "name", "ok", "size"]);
assert.deepEqual({ name: asked.name, size: asked.size, kind: asked.kind, format: asked.format, label: asked.label }, { name: "docs/report.md", size: 1000, kind: "format", format: "markdown", label: "Markdown" });
assert.deepEqual(Object.keys(asked.answers), [...QUOTE_PROVIDERS], "no provider asked: all three");
for (const provider of QUOTE_PROVIDERS) {
  const { kind, format, label, provider: own, ...rest } = effective({ name: "docs/report.md", size: 1000, provider, lang: "zh" });
  assert.deepEqual(asked.answers[provider], rest, `${provider}: effective's answer, the same function`);
  checkAnswer(asked.answers[provider], "zh", `supports ${provider}`);
}
assert.deepEqual(JSON.parse(JSON.stringify(asked)), asked, "plain data");
assert.equal(asked.answers.snapshot.actions.view, true, "today: a snapshot of Markdown shown");
const one = supportsAnswer({ name: "site/page.html", format: "gallery-html", size: 10, provider: "buffer", grant: ["view"], version: "current", runtime: { transport: "port", features: ["save"] }, lang: "en" }, { built: EMBED_PLANNED });
assert.deepEqual(Object.keys(one.answers), ["buffer"]);
assert.equal(one.format, "gallery-html");
assert.equal(one.answers.buffer.actions.edit.no, "grant");
assert.equal(HAN.test(one.answers.buffer.actions.edit.words), false);
const byGrant = supportsAnswer({ name: "a.md", size: 10, grant: { id: "g", actions: ["view", "quote"], doc: { provider: "snapshot", id: "x" } } });
assert.deepEqual(Object.keys(byGrant.answers), ["snapshot"], "the grant's document's provider");
const picture2 = supportsAnswer({ name: "docs/chart.png", size: 10, width: 10, height: 10, provider: "file" }, { built: EMBED_PLANNED });
assert.equal(picture2.kind, "preview");
assert.deepEqual(picture2.answers.file.views, ["image"]);
assert.equal(supportsAnswer({ name: "x.unknownkind", size: 0 }).kind, "unknown");
const shapes = [
  [null, ""], [[], ""], ["a.md", ""],
  [{ size: 1 }, "name"], [{ name: "", size: 1 }, "name"], [{ name: "a\nb.md", size: 1 }, "name"], [{ name: "x".repeat(1025), size: 1 }, "name"], [{ name: 5, size: 1 }, "name"],
  [{ name: "a.md" }, "size"], [{ name: "a.md", size: -1 }, "size"], [{ name: "a.md", size: 1.5 }, "size"], [{ name: "a.md", size: "10" }, "size"], [{ name: "a.md", size: 2 ** 60 }, "size"],
  [{ name: "a.md", size: 1, format: "csv" }, "format"], [{ name: "a.md", size: 1, format: "none" }, "format"], [{ name: "a.md", size: 1, format: 3 }, "format"],
  [{ name: "a.md", size: 1, provider: "disk" }, "provider"],
  [{ name: "a.md", size: 1, grant: ["view", "own"] }, "grant"], [{ name: "a.md", size: 1, grant: "view" }, "grant"], [{ name: "a.md", size: 1, grant: { actions: "view" } }, "grant"],
  [{ name: "a.md", size: 1, grant: Array(17).fill("view") }, "grant"], [{ name: "a.md", size: 1, grant: { actions: ["view"], doc: { provider: "disk" } } }, "grant"],
  [{ name: "a.md", size: 1, provider: "file", grant: { actions: ["view"], doc: { provider: "snapshot" } } }, "provider"],
  [{ name: "a.md", size: 1, version: "new" }, "version"],
  [{ name: "a.md", size: 1, runtime: "frame" }, "runtime"], [{ name: "a.md", size: 1, runtime: { transport: "socket" } }, "runtime.transport"], [{ name: "a.md", size: 1, runtime: { features: "save" } }, "runtime.features"],
  [{ name: "a.md", size: 1, runtime: { features: [""] } }, "runtime.features"], [{ name: "a.md", size: 1, runtime: { features: Array(65).fill("save") } }, "runtime.features"],
  [{ name: "a.png", size: 1, width: -1 }, "width"], [{ name: "a.png", size: 1, height: 1.5 }, "height"],
  [{ name: "a.md", size: 1, encoding: "" }, "encoding"], [{ name: "a.md", size: 1, encoding: "x".repeat(41) }, "encoding"],
  [{ name: "a.md", size: 1, lang: "fr" }, "lang"],
];
for (const [body, field] of shapes) {
  const answer = supportsAnswer(body);
  assert.equal(answer.ok, false, `refused: ${JSON.stringify(body)?.slice(0, 80)}`);
  assert.equal(answer.reason, "shape");
  assert.equal(typeof answer.problem, "string");
  if (field) assert.ok(answer.problem.startsWith(`${field}:`), `${field}: ${answer.problem}`);
  assert.equal(supportsProblem(body), answer.problem);
}
assert.equal(supportsProblem({ name: "a.md", size: 0, encoding: null, extra: { anything: true } }), null, "a field of no meaning left aside");
assert.deepEqual([...RUNTIME_TRANSPORTS], ["frame", "port", "none"]);
assert.deepEqual([...VERSION_STATES], ["current", "old"]);
// Whatever a request holds, an answer or a refusal, never a throw.
let seed = 7;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (list) => list[Math.floor(random() * list.length)];
const values = [undefined, null, 0, -1, 1.5, 2 ** 53, "", "a.md", "x.png", "y.csv", "z.unknownkind", "markdown", "image", "file", [], ["view"], { actions: ["edit"] }, { transport: "none" }, { features: ["save"] }, true, "zh", "old"];
for (let round = 0; round < 3000; round++) {
  const body = {};
  for (const field of ["name", "size", "format", "provider", "grant", "version", "runtime", "width", "height", "encoding", "lang"]) if (random() < 0.6) body[field] = pick(values);
  if (random() < 0.7) body.name = pick(["a.md", "b.txt", "c.png", "d.pdf", "e.html", "f.jsonl", "g.unknownkind"]);
  if (random() < 0.7) body.size = Math.floor(random() * 30 * MB);
  const answer = supportsAnswer(body, { built: random() < 0.5 ? EMBED_BUILT : EMBED_PLANNED });
  assert.equal(typeof answer.ok, "boolean");
  if (answer.ok) for (const [provider, each] of Object.entries(answer.answers)) checkAnswer(each, body.lang ?? language, `random ${round} ${provider}`);
}

console.log(`Checked what a panel can do with a file: ${rows.length} rows of FORMATS and PREVIEWS under the three sources, today and as planned, each action true or a reason of the table with its words in Chinese and English; a snapshot and a preview never edit; Markdown's 2 MB, a text's 2 MB and 20 MB, a picture's bytes and pixels; a grant, an old version, no channel or no saving, the first layer refusing saying why; a host's request checked field by field and answered as plain data, 3000 random ones never throwing.`);
