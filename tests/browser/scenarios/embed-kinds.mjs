import path from "node:path";
import { KIND_SAMPLES, kindBundle, startMockHost } from "../../fixtures/embed-host/host.mjs";

// The kinds of a snapshot beyond Markdown in a browser (docs/embed.md "Lines, quotes and what a panel can do"): the
// mock host of the second protocol hands in one sample of each kind (tests/fixtures/embed-host/snapshots/kinds/: a code file, a
// plain text, a CSV with a header and a line break in a quoted cell, a JSONL, a plain page with a script and a frame of its own, a
// YAML of CRLF line endings, a picture), asks a grant and a panel of each, and speaks to each page word for word (v2 原始消息):
//   embedKinds   each ready in its own view, the one it has (a text's source, a data file's raw lines, a picture), its lines
//                numbered; a code file's lines on the text surface (read only, colored); a plain page's script never run, its frame never made, its HTML its words; a
//                YAML's quote by its CRLF source's offsets; a CSV's quote with its record (its header none, a quoted line break
//                in its record), its selection said as raw; a JSONL's its line; another view asked of a data file: none, ready
//                where it is; another language: the raw view made again in it, its record's quote as before; a picture's page the
//                picture alone (loaded from its own path), its quote the picture whole, a reveal of it exact, of a line lost.

const FEATURES = ["quote", "actions", "links"];
const HELLO = { versions: [2], features: FEATURES, container: { transport: "frame", storage: "session", keys: [], clipboard: true } };
const VIEWS = { code: "source", text: "source", csv: "raw", jsonl: "raw", "web-html": "source", yaml: "source", image: "image" };
const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// A mock host beside the studio's server, registered for the second protocol, its page opened: `use(host, v2)`, then closed.
async function withHost(t, use) {
  const host = await startMockHost({ gallery: { port: t.port, data: path.join(t.root, "data") } });
  try {
    const v2 = await host.v2("宿主 embedKinds");
    await t.page.goto(`${host.origin}/`, { waitUntil: "load" });
    await use(host, v2);
  } finally {
    await host.close();
  }
}
// Bundle `bundle` handed in by host `v2`, a grant of it (view and quote) for the host's page, a panel of it: its answer.
async function panelOf(host, v2, bundle) {
  const put = await v2.push(bundle);
  if (put.status !== 201 && put.status !== 200) throw new Error(`a bundle: ${put.status} ${JSON.stringify(put.json)}`);
  const asked = await v2.grant({ workspace: "w", doc: { provider: "snapshot", id: put.json.snapshot }, actions: ["view", "quote"], origin: host.origin });
  if (asked.status !== 201) throw new Error(`a grant: ${asked.status} ${JSON.stringify(asked.json)}`);
  const made = await v2.panel({ grant: asked.json.grant.id });
  if (made.status !== 201) throw new Error(`a panel: ${made.status} ${JSON.stringify(made.json)}`);
  return made.json;
}
const logLength = (t) => t.page.evaluate(() => window.mockHost.log.length);
const frameOf = async (t, slot) => (await t.page.$(`iframe[title="${slot}"]`))?.contentFrame() ?? null;
const waitRaw = (t, slot, types, since, { re = null, timeout = 5000 } = {}) => t.page.evaluate((slot, types, since, re, timeout) => window.mockHost.waitFor((message) => message.slot === slot && message.raw && types.includes(message.type) && (re === null || message.data?.re === re), { since, timeout }), slot, [types].flat(), since, re, timeout).then((found) => found?.data ?? null);
const say = (t, slot, type, fields = {}, options = {}) => t.page.evaluate((slot, type, fields, options) => window.mockHost.v2(slot, type, fields, options), slot, type, fields, options);
async function ask(t, slot, type, fields, answers, { id, timeout = 5000 }) {
  const since = await logLength(t);
  await say(t, slot, type, fields, { id });
  return waitRaw(t, slot, answers, since, { re: id, timeout });
}
// Panel `made` in raw slot `slot`, its hello and open said as the page says hello: the page's ready (or problem) and its frame.
async function openRaw(t, slot, made) {
  const since = await logLength(t);
  await t.page.evaluate((slot, made, raw) => window.mockHost.open(slot, made, { raw }), slot, made, { hello: HELLO, port: false, open: { mode: "read" } });
  const said = await waitRaw(t, slot, ["ready", "problem"], since, { timeout: 15_000 });
  return { said, frame: await frameOf(t, slot) };
}
// In a page of lines (run in the frame): from character `from[1]` of line `from[0]` (from 1) to character `to[1]` of line `to[0]`
// (-1: its end). A grant's page of a text's lines is the text surface's: a line drawn (in view) found by its number in the gutter,
// beside it, its words in the spans its language colors; a page of rows (v1's) its .ln.
const selectRows = ({ from, to }) => {
  const surface = Boolean(document.querySelector(".cm-content"));
  const rows = surface ? null : [...document.querySelectorAll("main.web-source > .ln")].map((row) => row.lastElementChild);
  const lineOf = (line) => {
    if (rows) return rows[line - 1];
    const number = [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].find((each) => each.textContent === String(line) && getComputedStyle(each).visibility !== "hidden");
    const top = number?.getBoundingClientRect().top;
    return number ? [...document.querySelectorAll(".cm-content > .cm-line")].find((each) => Math.abs(each.getBoundingClientRect().top - top) < 2) : null;
  };
  const at = (line, offset) => {
    const element = lineOf(line);
    if (!element) throw new Error(`line ${line} is not drawn`);
    let left = offset < 0 ? element.textContent.length : offset;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let last = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (left <= node.length) return [node, left];
      left -= node.length;
      last = node;
    }
    return last ? [last, last.length] : [element, 0];
  };
  const range = document.createRange();
  range.setStart(...at(from[0], from[1]));
  range.setEnd(...at(to[0], to[1]));
  getSelection().removeAllRanges();
  getSelection().addRange(range);
};
const quoteOf = async (t, slot, id, fields = {}) => (await ask(t, slot, "quoteRequest", fields, "quote", { id }))?.quote ?? null;

export async function embedKinds(t) {
  await withHost(t, async (host, v2) => {
    const shown = {};
    for (const format of Object.keys(KIND_SAMPLES)) {
      const { bundle, source } = await kindBundle(format);
      const made = await panelOf(host, v2, bundle);
      const { said, frame } = await openRaw(t, format, made);
      t.check(said?.type === "ready" && said.view === VIEWS[format] && sameList(said.views, [VIEWS[format]]) && said.doc?.format === format && said.mode === "read" && said.actions?.quote === true, `${format}: ready in its own view, read only, a quote offered`, JSON.stringify(said));
      shown[format] = { said, frame, source, bundle };
    }

    // A text's page: its lines numbered on the text surface, read only, colored.
    const code = await shown.code.frame.evaluate(() => {
      const lines = [...document.querySelectorAll(".cm-content > .cm-line")];
      const numbers = [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].filter((each) => getComputedStyle(each).visibility !== "hidden").map((each) => each.textContent);
      const content = document.querySelector(".cm-content");
      return { count: lines.length, last: lines.at(-1)?.textContent ?? null, first: numbers[0], words: lines[0]?.textContent, readonly: content?.getAttribute("aria-readonly"), rows: document.querySelectorAll("main.web-source > .ln").length, colored: [...(content?.querySelectorAll(".cm-line span") ?? [])].some((span) => getComputedStyle(span).color !== getComputedStyle(content).color) };
    });
    const counted = code.count === shown.code.said.lines || (code.count === shown.code.said.lines + 1 && code.last === "");
    t.check(counted && code.first === "1" && code.words?.startsWith("// 把一行") && code.readonly === "true" && code.rows === 0 && code.colored, "a code file: its lines with their numbers on the text surface, read only, colored", JSON.stringify(code));
    // A plain page's HTML: its words, never drawn, its script never run.
    const web = await shown["web-html"].frame.evaluate(() => ({ title: document.title, frames: document.querySelectorAll("iframe").length, clicks: document.querySelectorAll("[onclick]").length, words: [...document.querySelectorAll(".cm-content > .cm-line")].map((line) => line.textContent).join("\n") }));
    t.check(web.title !== "脚本跑了" && web.frames === 0 && web.clicks === 0 && web.words.includes('<iframe src="https://example.com/"></iframe>') && web.words.includes("<script>document.title"), "a plain page: its HTML its words, no frame of it, no script of it run", JSON.stringify({ ...web, words: web.words.slice(0, 120) }));
    // A YAML of CRLF: a word of its second line, by its source's offsets.
    await shown.yaml.frame.evaluate(selectRows, { from: [2, 2], to: [2, 7] });
    const yaml = await quoteOf(t, "yaml", "q1");
    const crlf = shown.yaml.source.toString("utf8");
    t.check(yaml?.view === "source" && yaml.text === "title" && yaml.lines.start === 2 && yaml.lines.end === 2 && yaml.locate?.start === crlf.indexOf("title") && yaml.record === undefined, "a YAML of CRLF: its word, its line, its source's offsets (CRLF counted), no record", JSON.stringify(yaml));

    // A CSV's raw lines: a quote with its record, as the folders number them.
    const csvSince = await logLength(t);
    await shown.csv.frame.evaluate(selectRows, { from: [4, 0], to: [4, -1] });
    const changed = await waitRaw(t, "csv", "selectionChanged", csvSince);
    t.check(changed?.selection?.view === "raw" && changed.selection.lines.start === 4 && changed.selection.kind === "text" && !JSON.stringify(changed).includes("华北"), "a CSV's selection: said as raw, by its lines, no word of it", JSON.stringify(changed));
    const second = await quoteOf(t, "csv", "q1");
    t.check(second?.view === "raw" && second.text === "华北,Q1,98," && second.lines.start === 4 && second.record?.index === 2, "line 4: the second record (the first spans lines 2 and 3)", JSON.stringify(second));
    await shown.csv.frame.evaluate(selectRows, { from: [3, 0], to: [3, 2] });
    const inCell = await quoteOf(t, "csv", "q2");
    t.check(inCell?.record?.index === 1 && inCell.lines.start === 3, "a quoted cell's second line: its record's", JSON.stringify(inCell));
    await shown.csv.frame.evaluate(selectRows, { from: [1, 0], to: [1, 4] });
    const header = await quoteOf(t, "csv", "q3");
    t.check(header?.lines?.start === 1 && header.record === undefined, "its header: no record", JSON.stringify(header));
    // Another view asked of a data file: it has none, the page stays where it is, ready again.
    const stay = await ask(t, "csv", "open", { mode: "read", want: { view: "rendered" } }, "ready", { id: "m1" });
    t.check(stay?.view === "raw" && stay.gen === shown.csv.said.gen, "another view asked: none of its, ready where it is", JSON.stringify(stay));
    // Another language: the raw view made again in it, one generation on; its quote as before.
    const since = await logLength(t);
    await say(t, "csv", "look", { lang: "en" });
    const again = await waitRaw(t, "csv", "ready", since, { timeout: 15_000 });
    const english = await (await frameOf(t, "csv")).evaluate(() => ({ lang: JSON.parse(document.getElementById("gallery-embed").textContent).lang, path: location.pathname }));
    t.check(again?.view === "raw" && again.gen === shown.csv.said.gen + 1 && english.lang === "en" && english.path.endsWith("/raw"), "another language: the raw view made again in it", JSON.stringify({ again, english }));
    await (await frameOf(t, "csv")).evaluate(selectRows, { from: [5, 0], to: [6, -1] });
    const later = await quoteOf(t, "csv", "q4");
    t.check(later?.record?.index === 3 && later.lines.start === 5 && later.lines.end === 6, "lines of two records: the first one's, in the page made again", JSON.stringify(later));

    // A JSONL's line: its record.
    await shown.jsonl.frame.evaluate(selectRows, { from: [3, 0], to: [3, -1] });
    const jsonl = await quoteOf(t, "jsonl", "q1", { context: "lines" });
    t.check(jsonl?.view === "raw" && jsonl.record?.index === 3 && jsonl.lines.start === 3 && jsonl.context?.lines?.start === 3, "a JSONL's third line: its third record", JSON.stringify(jsonl));

    // A picture's page: the picture alone, from its own path; its quote the picture whole.
    const picture = await shown.image.frame.evaluate(async () => {
      const image = document.querySelector("main.embed-picture img");
      if (image && !image.complete) await new Promise((resolve) => image.addEventListener("load", resolve, { once: true }));
      return { width: image?.naturalWidth, height: image?.naturalHeight, src: image?.getAttribute("src"), rows: document.querySelectorAll(".ln").length, others: document.querySelectorAll("main > :not(img)").length };
    });
    t.check(picture.width === 240 && picture.height === 120 && /\/r\/docs\/chart\.png$/.test(picture.src ?? "") && picture.rows === 0 && picture.others === 0, "a picture's page: the picture alone, loaded from its own path", JSON.stringify(picture));
    const whole = await quoteOf(t, "image", "q1");
    t.check(whole?.view === "image" && whole.whole === true && whole.text === "" && whole.image?.path === "docs/chart.png" && whole.image.width === 240 && whole.image.height === 120 && whole.doc?.version === shown.image.bundle.artifact.id, "its quote: the picture whole, its path and size", JSON.stringify(whole));
    const exact = await ask(t, "image", "reveal", { quote: whole }, "place", { id: "r1" });
    t.check(exact?.found?.state === "exact" && exact.place?.view === "image", "a reveal of that quote: exact", JSON.stringify(exact));
    const lost = await ask(t, "image", "reveal", { line: 3 }, "place", { id: "r2" });
    t.check(lost?.found?.state === "lost", "a reveal of a line of a picture: lost", JSON.stringify(lost));
  });
}
