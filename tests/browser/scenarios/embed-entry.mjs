import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { projectRoot } from "../../../src/shared/paths.mjs";

// The embed's entry (docs/embed.md "The embed and its two protocols"), with a host of the scenario's own: a server of its
// own origin (127.0.0.1, another port) whose page frames a panel's page, as a host's window would. Nothing of the workbench is
// opened, no folder added, nothing scanned: the studio's server takes the host's requests (its key read from the studio's data
// folder), and the browser opens the host's page alone.
// embedInit: the host's key made as it first asks; a snapshot of tests/fixtures/embed/review.md handed in, a panel made for the
//   host's origin; the frame hidden until the host's init, then `ready` (its version, its view, its lines), posted to the host's
//   origin and from the embed's alone; a selection of the second paragraph's words quoted by that paragraph's two lines; a reveal
//   of a heading answered by a place; the document's own script never run, the kit's scripts run; the same panel framed by a page
//   of another origin (localhost, the same port) refused by its frame-ancestors; disposed, its address answers 404.

const FIXTURE = path.join(projectRoot, "tests", "fixtures", "embed", "review.md");

export async function embedInit(t) {
  const ask = (pathname, body, headers = {}) => new Promise((resolve, reject) => {
    const text = JSON.stringify(body);
    const request = http.request({ host: "127.0.0.1", port: t.port, path: pathname, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), ...headers } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        let json = null;
        try {
          json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {}
        resolve({ status: response.statusCode, json });
      });
    });
    request.on("error", reject);
    request.end(text);
  });
  const first = await ask("/__gallery/host/panel", {});
  t.check(first.status === 401, "a host's request without the key refused", JSON.stringify(first));
  const key = (await fs.readFile(path.join(t.root, "data", "host.key"), "utf8")).trim();
  const auth = { Authorization: `Bearer ${key}` };
  const source = await fs.readFile(FIXTURE);
  const sha256 = createHash("sha256").update(source).digest("hex");
  const kept = await ask("/__gallery/host/snapshot", { artifact: { id: "review-1", sha256 }, path: "docs/review.md", format: "markdown", source: source.toString("base64"), resources: [] }, auth);
  t.check(kept.status === 201, "the snapshot handed in", JSON.stringify(kept));
  const snapshot = kept.json?.snapshot;

  // The host: its page frames the panel and keeps every message of the embed's origin from that frame (and the origin it came from).
  let hostPage = "";
  const host = http.createServer((request, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    response.end(hostPage);
  });
  await new Promise((resolve) => host.listen(0, "127.0.0.1", resolve));
  const hostPort = host.address().port;
  const hostOrigin = `http://127.0.0.1:${hostPort}`;
  try {
    const made = await ask("/__gallery/host/panel", { snapshot, origin: hostOrigin }, auth);
    t.check(made.status === 201 && made.json?.origin !== `http://127.0.0.1:${t.port}`, "a panel made, its page on an origin of its own", JSON.stringify(made));
    const panel = made.json;
    hostPage = `<!doctype html><html><head><meta charset="utf-8"><title>host</title><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%}</style></head><body><iframe id="panel" src="${panel.address}"></iframe><script>
      window.got = []; window.others = 0;
      const embed = ${JSON.stringify(panel.origin)};
      addEventListener("message", (event) => {
        if (event.origin === embed && event.source === document.getElementById("panel").contentWindow) window.got.push(event.data);
        else window.others++;
      });
      window.send = (message) => document.getElementById("panel").contentWindow.postMessage({ protocol: "gallery/embed", v: 1, panel: ${JSON.stringify(panel.panel)}, ...message }, embed);
    </script></body></html>`;
    await t.page.goto(`${hostOrigin}/`, { waitUntil: "load" });
    const frame = t.page.frames().find((each) => each.url().startsWith(panel.origin));
    t.check(Boolean(frame), "the panel's page framed by the host's", t.page.frames().map((each) => each.url()).join(", "));
    t.check(await frame.evaluate(() => document.documentElement.style.visibility) === "hidden", "nothing shown before the host's init");
    t.check((await t.page.evaluate(() => window.got.length)) === 0, "nothing said before the host's init");
    await t.page.evaluate((id, hash) => window.send({ type: "init", snapshot: id, sha256: hash }), snapshot, sha256);
    await t.page.waitForFunction(() => window.got.some((message) => message.type === "ready"), { timeout: 10_000 }).catch(() => {});
    const ready = (await t.page.evaluate(() => window.got)).find((message) => message.type === "ready");
    t.check(ready?.view === "rendered" && ready?.version?.id === "review-1" && ready?.version?.sha256 === sha256 && ready?.snapshot === snapshot && ready?.lines === source.toString("utf8").split("\n").length - 1, "init → ready: the version, the view, the lines", JSON.stringify(ready));
    t.check(await frame.evaluate(() => document.documentElement.style.visibility) === "", "shown once the host's init named its version");
    t.check((await t.page.evaluate(() => window.others)) === 0, "every message came from the embed's frame and origin");
    t.check(await frame.evaluate(() => window.ran === undefined), "the document's own script never ran");
    t.check(await frame.evaluate(() => document.documentElement.getAttribute("data-ge-language") === "zh" && typeof window.DocState === "object"), "the kit's scripts ran (its language, its state)");
    // A selection of the paragraph's words: its two lines quoted.
    await frame.evaluate(() => {
      const paragraph = [...document.querySelectorAll("p[data-block-id]")].find((each) => each.textContent.startsWith("这一季"));
      const range = document.createRange();
      range.setStart(paragraph.firstChild, 1);
      range.setEnd(paragraph.firstChild, 4);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    await t.page.waitForFunction(() => window.got.some((message) => message.type === "quote" && message.quote), { timeout: 5000 }).catch(() => {});
    const quote = (await t.page.evaluate(() => window.got)).find((message) => message.type === "quote")?.quote;
    t.check(quote?.anchor?.kind === "text_range" && quote.anchor.startLine === 8 && quote.anchor.endLine === 9 && quote.excerpt.startsWith("这一季做完了三件事") && quote.locate?.quote === "一季做", "a selection quoted by its paragraph's whole lines", JSON.stringify(quote));
    await frame.evaluate(() => getSelection().removeAllRanges());
    await t.page.waitForFunction(() => window.got.filter((message) => message.type === "quote").at(-1)?.quote === null, { timeout: 5000 }).catch(() => {});
    t.check((await t.page.evaluate(() => window.got.filter((message) => message.type === "quote").at(-1)?.quote)) === null, "nothing selected: quote null");
    // A reveal of a heading: the page scrolled there, a place said.
    await t.page.evaluate(() => { window.got = []; window.send({ type: "reveal", heading: "下一步" }); });
    await t.page.waitForFunction(() => window.got.some((message) => message.type === "place"), { timeout: 5000 }).catch(() => {});
    t.check(await frame.evaluate(() => document.querySelector("[data-embed-reveal]")?.textContent === "下一步"), "a reveal of a heading marks it");
    // Framed by a page of another origin (localhost: another host name, the same port): the frame refused.
    const other = await t.page.browserContext().newPage();
    try {
      await other.goto(`http://localhost:${hostPort}/`, { waitUntil: "load" });
      await t.sleep(500);
      const refused = other.frames().find((each) => each !== other.mainFrame());
      const inside = refused ? await refused.evaluate(() => Boolean(document.getElementById("gallery-embed"))).catch(() => false) : false;
      t.check(Boolean(refused) && !inside, "a page of another origin may not frame the panel (frame-ancestors)", refused?.url());
    } finally {
      await other.close();
    }
    const disposed = await ask("/__gallery/host/dispose", { panel: panel.panel }, auth);
    t.check(disposed.status === 200, "disposed");
    const after = await fetch(panel.address).then((response) => response.status).catch((error) => error.message);
    t.check(after === 404, "a disposed panel's address answers 404", String(after));
  } finally {
    await new Promise((resolve) => host.close(resolve));
  }
}
