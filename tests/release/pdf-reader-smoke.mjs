import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { MEDIA_DIR } from "../fixtures/media/index.mjs";

// The PDF reader of the installed package (docs/render.md "The PDF reader"): the page the chart sandbox serves from the release's
// kit/ and vendor/pdfjs/, framed by a page of the workbench as PdfFrameHost frames it (<iframe sandbox="allow-scripts">), handed its
// port and a PDF's bytes whole: it says ready (its worker started), then a state of the PDF's pages; its first page drawn, its text
// laid over it. The PDF is one in a font it does not carry, Chinese, so the character maps and the standard fonts the release
// copies are read too; a picture's is the decoders'. No page error, no request of the reader's refused.
export async function pdfReaderSmoke({ browser, origin }) {
  const tab = await browser.newPage();
  // What went wrong, by the address it came from: the reader's alone are held against it (the workbench's own page is the main smoke's).
  const errors = [];
  tab.on("pageerror", (error) => errors.push({ url: null, text: error.message }));
  tab.on("console", (message) => { if (message.type() === "error") errors.push({ url: message.location()?.url ?? "", text: message.text() }); });
  tab.on("requestfailed", (request) => errors.push({ url: request.url(), text: request.failure()?.errorText ?? "failed" }));
  tab.on("response", (response) => { if (response.status() >= 400) errors.push({ url: response.url(), text: String(response.status()) }); });
  let sandbox = null;
  try {
    await tab.goto(`${origin}/`, { waitUntil: "load" });
    for (const [file, words] of [["cjk-nonembedded.pdf", "图片音频视频"], ["scanned.pdf", null]]) {
      const bytes = fs.readFileSync(path.join(MEDIA_DIR, "pdf", file));
      const said = await tab.evaluate(async (base64) => {
        const { frame } = await (await fetch("/__gallery/workspace/pdf-reader")).json();
        if (!frame) return { frame };
        const data = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)).buffer;
        document.querySelector("iframe.smoke-pdf")?.remove();
        const iframe = document.createElement("iframe");
        iframe.className = "smoke-pdf";
        iframe.setAttribute("sandbox", "allow-scripts");
        iframe.style.cssText = "position:fixed;inset:0;width:800px;height:600px;z-index:99999;border:0;background:#fff";
        const heard = [];
        const result = new Promise((resolve) => {
          const timer = setTimeout(() => resolve("no state in 20 s"), 20000);
          iframe.addEventListener("load", () => {
            const channel = new MessageChannel();
            channel.port1.onmessage = ({ data: message }) => {
              heard.push(message?.t);
              if (message?.t === "ready") channel.port1.postMessage({ t: "open", size: data.byteLength, bytes: data, theme: "light", page: 1, scale: "page-width", words: { page: "第 {0} 页" } }, [data]);
              else if (message?.t === "state") { clearTimeout(timer); resolve(message); }
              else if (message?.t === "trouble") { clearTimeout(timer); resolve(message); }
            };
            iframe.contentWindow.postMessage({ g: "gallery-pdf-port" }, "*", [channel.port2]);
          }, { once: true });
        });
        iframe.src = frame;
        document.body.append(iframe);
        return { frame, said: await result, heard };
      }, bytes.toString("base64"));
      sandbox = said.frame ? new URL(said.frame).origin : null;
      assert.ok(said.frame && new URL(said.frame).origin !== origin && /\/pdf\/[0-9a-f]{16}\/reader\.html$/.test(said.frame), `the reader's page on the chart sandbox's origin: ${JSON.stringify(said)}`);
      assert.ok(said.said?.t === "state" && said.said.pages === 1 && said.said.page === 1, `${file}: ready, then its page (${JSON.stringify(said)})`);
      const reader = tab.frames().find((frame) => frame.url() === said.frame);
      assert.ok(reader, "the reader's frame");
      // Drawn, then its text laid over it (the text layer comes after the canvas).
      const drawn = await reader.waitForFunction((words) => {
        const canvas = document.querySelector('.page[data-page-number="1"] canvas');
        const text = document.querySelector('.page[data-page-number="1"] .textLayer')?.textContent ?? "";
        if (!canvas?.width || (words && !text.includes(words))) return null;
        const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        let ink = 0;
        for (let at = 0; at < pixels.length; at += 4) if (pixels[at] < 128 && pixels[at + 3] > 0) ink++;
        return ink > 200 ? { ink, text } : null;
      }, { timeout: 20000, polling: 200 }, words).then((handle) => handle.jsonValue(), () => null);
      const seen = drawn ?? await reader.evaluate(() => ({ canvas: document.querySelector('.page[data-page-number="1"] canvas')?.width ?? 0, text: document.querySelector('.page[data-page-number="1"] .textLayer')?.textContent ?? "" })).catch(() => null);
      assert.ok(drawn, `${file}: its first page drawn${words ? `, its text laid over it (${words}: the character maps)` : ""} (${JSON.stringify(seen)})`);
    }
    const its = errors.filter((error) => error.url === null || (sandbox && error.url.startsWith(sandbox)));
    assert.deepEqual(its, [], "the reader: no page error, nothing of its refused");
  } finally {
    await tab.close();
  }
  console.log("PDF reader smoke passed: the installed reader's page on the chart sandbox, its worker, character maps, fonts and decoders; two PDFs drawn.");
}
