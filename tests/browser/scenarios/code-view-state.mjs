import { settledOf, shownFrame, sourceFolder } from "./source-view.mjs";

// A reader's reading state on a Markdown page (0.5.2, 03 §4; docs/editor.md "Reading state", docs/folders.md "Reading state"):
// kept in this browser alone (localStorage's gallery-edit:view-state), never in the .md.
// folderCodeViewState  in an Obsidian vault, a code block's long lines scrolled (the wrap button, a Markdown page's since 0.5.2) and
//                      its frame dragged shorter, a callout its file folds (`[!tip]-`) opened: no commit asked, the .md's bytes and
//                      time, its kept state and its history as they were; opened again: as the reader left it; another .md of the
//                      same blocks: as its file says.
// (The Gallery document's: codeViewState, in scenarios.mjs.)

const code = ["function total(items) {", "  let sum = 0;", "  for (const item of items) sum += item;", "  return sum;", "}", ...Array.from({ length: 60 }, (_, index) => `const value${index + 1} = ${index + 1};`)].join("\n");
const NOTE = `# 阅读状态\n\n前文\n\n\`\`\`js\n${code}\n\`\`\`\n\n> [!tip]- 贴士\n> 收起的提示\n\n尾段\n`;

export async function folderCodeViewState(t, { openHome, waitFor, workbenchPost }) {
  const made = await sourceFolder(t, { openHome, workbenchPost }, "view-state", { "阅读.md": NOTE, "另一篇.md": NOTE, ".obsidian/app.json": "{}\n" });
  const file = `${made.root}/阅读.md`;
  await waitFor(t, () => made.idOf("阅读.md"), 10000);
  const id = await made.idOf("阅读.md");
  const commits = [];
  const listen = (request) => { if (/\/__gallery\/(edit\/commit|folder\/text-edit)/.test(request.url())) commits.push(request.url()); };
  t.page.on("request", listen);
  const open = async (name) => {
    await made.click(name);
    const frame = await shownFrame(t, waitFor, await made.idOf(name));
    t.check(Boolean(frame), `${name} shows`);
    await t.sleep(400);
    return frame;
  };
  const versions = () => t.page.evaluate(async ({ folder, slug }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${folder}/__gallery/edit/history`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug, action: "versions", all: true }) });
    return (await response.json()).versions?.length ?? -1;
  }, { folder: made.folder.id, slug: id });
  // A part of the page (`selector`) in the window's coordinates, scrolled into view (`at`: the block's bottom half shown).
  const where = async (frame, selector, at = "center") => {
    const box = await (await frame.frameElement()).boundingBox();
    const rect = await frame.evaluate((selector, at) => {
      const node = document.querySelector(selector);
      if (at === "bottom") {
        node.scrollIntoView({ block: "end" });
        scrollBy(0, 200);
      } else node.scrollIntoView({ block: "center" });
      return node.getBoundingClientRect().toJSON();
    }, selector, at);
    return { x: box.x + rect.left + rect.width / 2, y: box.y + rect.top + rect.height / 2, bottom: box.y + rect.bottom };
  };
  const stateOf = (frame) => frame.evaluate(() => {
    const node = document.querySelector("main .doc-code");
    const callout = document.querySelector("main blockquote[data-md-callout]");
    return {
      wrap: node.getAttribute("data-ge-view-wrap"), height: node.getAttribute("data-ge-view-height"), tall: Math.round(node.querySelector(":scope > pre").getBoundingClientRect().height),
      wrapButton: Boolean(node.querySelector(".doc-code-wrap")) && getComputedStyle(node.querySelector(".doc-code-wrap")).display !== "none",
      callout: callout ? { folded: callout.hasAttribute("data-md-folded"), sign: callout.getAttribute("data-md-fold") } : null,
    };
  });

  let frame = await open("阅读.md");
  if (!frame) return;
  const before = { ...(await settledOf(t, file, id)), versions: await versions() };
  let now = await stateOf(frame);
  t.check(now.wrapButton && now.callout?.folded === true && now.callout.sign === "-" && now.wrap === null && now.height === null, "a Markdown page's code block has its wrap button; the callout folded as its file says", JSON.stringify(now));
  const tall = now.tall;

  // The code's long lines scrolled by its wrap button (the pointer over the block first: its tools show under it).
  const block = await where(frame, "main .doc-code");
  await t.page.mouse.move(block.x, block.y, { steps: 3 });
  await t.sleep(200);
  const wrap = await where(frame, "main .doc-code .doc-code-wrap");
  await t.page.mouse.move(wrap.x, wrap.y, { steps: 2 });
  await t.sleep(150);
  await t.page.mouse.click(wrap.x, wrap.y);
  await t.sleep(300);
  // Its bottom edge dragged 300px up.
  const edge = await where(frame, "main .doc-code", "bottom");
  await t.page.mouse.move(edge.x, edge.bottom - 40, { steps: 3 });
  await t.sleep(150);
  await t.page.mouse.move(edge.x, edge.bottom + 2, { steps: 2 });
  await t.sleep(250);
  await t.page.mouse.down();
  await t.page.mouse.move(edge.x, edge.bottom - 150, { steps: 4 });
  await t.page.mouse.move(edge.x, edge.bottom - 300, { steps: 4 });
  await t.sleep(100);
  await t.page.mouse.up();
  await t.sleep(300);
  // The callout opened by its fold button.
  const fold = await where(frame, "main blockquote[data-md-callout] .doc-md-callout-fold");
  await t.page.mouse.click(fold.x, fold.y);
  await t.sleep(300);
  now = await stateOf(frame);
  t.check(now.wrap === "0" && now.height === "px" && now.tall < tall - 200 && now.callout?.folded === false, "scrolled, its frame shorter, the callout opened: the reader's", JSON.stringify({ now, tall }));
  await t.sleep(1500);
  const after = { ...(await settledOf(t, file, id)), versions: await versions() };
  // origin.json is where the file is (the server's FileRegistry writes it a moment after a file shows): no state of the reader's.
  const kept = (state) => state.split("\n").filter((line) => !line.startsWith("origin.json ")).join("\n");
  t.check(commits.length === 0 && after.file === before.file && kept(after.state) === kept(before.state) && after.versions === before.versions,
    "no commit asked; the .md's bytes and time, its kept state and its history as they were", JSON.stringify({ commits, before, after }));

  // Opened again: as the reader left it.
  await open("另一篇.md");
  frame = await open("阅读.md");
  now = await stateOf(frame);
  t.check(now.wrap === "0" && now.height === "px" && now.tall < tall - 200 && now.callout?.folded === false, "opened again: as the reader left it", JSON.stringify(now));
  // Another .md of the same blocks: as its file says.
  const other = await open("另一篇.md");
  now = await stateOf(other);
  t.check(now.wrap === null && now.height === null && now.callout?.folded === true, "another .md: as its file says", JSON.stringify(now));
  t.check(commits.length === 0 && (await settledOf(t, file, id)).file === before.file, "still no commit, the .md as it was", JSON.stringify(commits));
  t.page.off("request", listen);
}
