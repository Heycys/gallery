import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// What 搜索文档 says under its results (0.5.4, docs/folders.md "Search"; searchTold): a folder of 60 notes of one word lists 50 and says
// so, a rarer word nothing; one short line for the files found by their names alone, only where there are any (only in the cloud, past
// the room, not written: the server's answers with these facts put in, as no file here is in a cloud); while a large folder is still
// looked through (`looking`) what is found so far is listed, 正在搜索… at the field's end, asked again by the same asker, the lines said
// only once it is done. With GALLERY_TOLD_SHOTS=<folder> it saves its screenshots there.

export async function searchTold(t, { waitFor, openHome, workbenchPost }) {
  const root = path.join(t.root, "told");
  await fs.mkdir(root, { recursive: true });
  for (let n = 0; n < 60; n += 1) await fs.writeFile(path.join(root, `note-${n}.md`), `# 第 ${n} 篇\n\n到处都有的草莓。${n === 7 ? "只有一篇的山楂。" : ""}\n`);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.evaluate(() => {
    const real = window.fetch;
    window.__asked = [];
    window.__facts = {}; // words -> the facts put into their answers, one after another, the last staying
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.url ?? String(input), location.href);
      const response = await real(input, init);
      if (!url.pathname.endsWith("/workspace/search")) return response;
      const words = url.searchParams.get("q");
      const answer = await response.json();
      const facts = window.__facts[words] ?? [];
      const { from, to, ...put } = (answer.pending ? null : facts.length > 1 ? facts.shift() : facts[0]) ?? {};
      if (to) answer.results = answer.results.slice(from, to);
      window.__asked.push({ words, by: url.searchParams.get("by"), at: performance.now(), pending: answer.pending });
      return new Response(JSON.stringify({ ...answer, ...put }), { status: response.status, headers: { "Content-Type": "application/json" } });
    };
  });
  const panel = () => t.page.evaluate(() => ({
    rows: document.querySelectorAll(".search-item").length,
    titles: [...document.querySelectorAll(".search-item .t")].map((node) => node.textContent),
    told: [...document.querySelectorAll(".search-told")].map((node) => node.textContent),
    waiting: document.querySelector(".search-wait")?.textContent ?? null,
    empty: [...document.querySelectorAll(".search-list .menu-empty:not(.search-cut)")].map((node) => node.textContent),
  }));
  const type = async (words) => {
    await t.page.evaluate(() => document.querySelector(".search-clear")?.click());
    await t.page.type(".search-bar input", words);
  };
  const settled = (told, rows) => waitFor(t, async () => {
    const now = await panel();
    return !now.waiting && now.told.join("|") === told.join("|") && now.rows === rows;
  }, 20000);
  const shoot = async (name) => {
    if (process.env.GALLERY_TOLD_SHOTS) await t.page.screenshot({ path: path.join(process.env.GALLERY_TOLD_SHOTS, `${name}.png`) });
  };
  await t.page.evaluate(() => document.querySelector(".sb-search").click());
  await t.page.waitForSelector(".search-bar input", { timeout: 5000 });
  await type("草莓");
  t.check(await settled(["结果很多，只列出了一部分"], 50), "a word of 60 notes: 50 listed, and said", JSON.stringify(await panel()));
  await type("山楂");
  t.check(await settled([], 1), "a word of one: nothing said", JSON.stringify(await panel()));

  await t.page.evaluate(() => {
    window.__facts.山楂 = [{ looking: true }, { looking: true }, { looking: true }, { cloud: 3 }];
    window.__asked = [];
  });
  await type("山楂");
  t.check(await waitFor(t, async () => {
    const now = await panel();
    return now.rows === 1 && now.waiting === "正在搜索…";
  }, 8000), "still looking: what is found listed, 正在搜索… at the field's end", JSON.stringify(await panel()));
  t.check((await panel()).told.length === 0, "nothing said under it yet");
  t.check(await settled(["有 3 个文件只在云端，只按名字找过"], 1), "then how many files were only in the cloud", JSON.stringify(await panel()));
  await shoot("cloud");
  const asked = await t.page.evaluate(() => window.__asked.filter((each) => each.words === "山楂"));
  t.check(asked.length === 4 && new Set(asked.map((each) => each.by)).size === 1 && Boolean(asked[0].by), "asked again until it was done, by the same asker, no more after", JSON.stringify(asked));
  // (The shortest of the waits: a busy machine makes any of them longer, a timer of a second none shorter.)
  t.check(Math.min(...asked.slice(1).map((each, n) => each.at - asked[n].at)) < 900, "sooner than the second a folder still being read is given", JSON.stringify(asked));

  await t.page.evaluate(() => {
    window.__facts.草莓 = [{ looking: true, from: 40, to: 43 }, { room: 12, named: 5 }];
  });
  await type("草莓");
  let first = [];
  t.check(await waitFor(t, async () => (first = (await panel()).titles).length === 3, 8000), "the first three found listed", JSON.stringify(first));
  t.check(await settled(["文字太多，有 12 个文件只按名字找过", "暂时存不下搜索要用的内容，有 5 个文件只按名字找过", "结果很多，只列出了一部分"], 50), "each reason a line of its own", JSON.stringify(await panel()));
  await t.page.evaluate(() => { document.querySelector(".search-list").scrollTop = 1e6; });
  await shoot("each");
  const { titles } = await panel();
  t.check(titles.slice(0, 3).join() === first.join() && new Set(titles).size === 50, "what was listed first stays in its place, the rest after it, none twice", JSON.stringify([first, titles.slice(0, 6)]));
  await t.page.evaluate(() => {
    window.__facts.不存在的字 = [{ cloud: 1 }];
  });
  await type("不存在的字");
  t.check(await waitFor(t, async () => (await panel()).empty.includes("没有找到结果") && (await panel()).told.length === 1, 8000), "said under 没有找到结果 too", JSON.stringify(await panel()));
  await shoot("none");
}
