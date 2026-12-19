import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

// The acceptance checks of an Agent doing what the user can (written as a shell script, 2026-11-11, 21 checks then; 0.2.3 failed
// all 21), run by the release smoke test on its own installed package, data and folders: the same commands and JSON fields, a
// document named by its path (stage 5a-F1: the final layout, no workspace). Each check prints PASS or FAIL; any FAIL fails the
// smoke test, after all are said. Not here, being the old layout's alone (stage 5a deletes the commands): workspaces, trash and
// its list and restore, copy --to, column new, new --column, move --column, a page into the trash; nor duplicate <path> and
// favorite <path>, which stage 5a-C adds (their checks come with them).
const ANY = [0, 1, 2, 3, 4];

export async function parityAcceptance({ gallery, mine, temp, executablePath }) {
  const run = (args) => gallery(args, { expect: ANY });
  const json = (args) => {
    const result = run(args);
    try {
      return { value: JSON.parse(result.stdout), result };
    } catch {
      return { value: null, result };
    }
  };
  // What the shell script reads as the list: documents, items, pages or packs, else the value itself.
  const listOf = (value) => [].concat(value?.documents ?? value?.items ?? value?.pages ?? value?.packs ?? value ?? []);
  const first = (result) => `${result.stdout}\n${result.stderr}`.trim().split(/\r?\n/)[0]?.slice(0, 160) ?? "";
  const failures = [];
  let passed = 0;
  const ok = (description, holds, why = "") => {
    if (holds) {
      passed++;
      console.log(`PASS  parity: ${description}`);
    } else {
      failures.push(description);
      console.log(`FAIL  parity: ${description}${why ? `（${why}）` : ""}`);
    }
  };
  const weekly = path.join(mine, "周报.html");
  const exportsFolder = path.join(temp, "parity-exports");
  run(["new", weekly, "周报", "--no-browser"]);
  run(["open", "--no-browser"]);

  console.log("— 给 Agent 读的 JSON");
  {
    const { value, result } = json(["list", "--folder", mine, "--json"]);
    const documents = (value?.folders ?? []).flatMap((folder) => folder.documents ?? []);
    ok("list --folder --json 能解析，有 周报.html", documents.some((entry) => entry?.path === "周报.html"), first(result));
  }

  console.log("— 文档");
  const looked = run(["set", weekly, "--font", "serif"]);
  ok("set --font serif 写进这篇的作者版式（<head> 的 gallery:look）", /<meta name="gallery:look" content="[^"]*font=serif/.test(fs.readFileSync(weekly, "utf8")), first(looked));
  const markdown = run(["export", weekly, "--format", "markdown", "--out", exportsFolder]);
  ok("export --format markdown 写出 .md", fs.existsSync(exportsFolder) && fs.readdirSync(exportsFolder).some((name) => name.endsWith(".md")), first(markdown));
  if (executablePath) {
    const pdf = run(["export", weekly, "--format", "pdf", "--out", exportsFolder]);
    ok("export --format pdf 写出 .pdf", fs.existsSync(exportsFolder) && fs.readdirSync(exportsFolder).some((name) => name.endsWith(".pdf")), first(pdf));
  } else ok("export --format pdf 写出 .pdf", false, "no Chrome or Edge on this machine");

  console.log("— 自定义页");
  run(["page", "new", "board", "看板"]);
  const renamed = run(["page", "set", "board", "--title", "工作台"]);
  ok("page set --title 改名", listOf(json(["page", "list", "--json"]).value).some((entry) => entry?.slug === "board" && entry?.title === "工作台"), first(renamed));

  console.log("— 组件列表");
  const soft = run(["block", "pack", "on", "gallery-soft"]);
  ok("block pack on 打开柔光风格", listOf(json(["block", "pack", "list", "--json"]).value).find((entry) => (entry?.id ?? entry?.pack) === "gallery-soft")?.enabled === true, first(soft));
  run(["block", "pack", "off", "gallery-soft"]); // as the smoke test found it: 柔光风格 off

  console.log("— 批注、上下文、历史");
  {
    const { value, result } = json(["notes", weekly, "--json"]);
    ok("notes <file> --json 列出批注（可以是空的）", value !== null, first(result));
  }
  {
    const { value, result } = json(["status", "--json"]);
    ok("status --json 说明浏览器里开着什么（可以是空的）", value !== null, first(result));
  }
  run(["open", weekly, "--no-browser"]);
  // The Agent's first version over the starter (a new document's first write is no change to review:
  // docs/editor.md "Agent's changes", 2026-11-13), then its change, which revert takes back.
  fs.writeFileSync(weekly, fs.readFileSync(weekly, "utf8").replace(/<p><\/p>/, "<p>本周进展。</p>"));
  await new Promise((resolve) => setTimeout(resolve, 2000));
  fs.writeFileSync(weekly, fs.readFileSync(weekly, "utf8").replace("</main>", "<p>PARITY-MARK</p></main>"));
  await new Promise((resolve) => setTimeout(resolve, 2000));
  const reverted = run(["revert", weekly]);
  ok("revert <file> 撤回 Agent 刚才的修改", !fs.readFileSync(weekly, "utf8").includes("PARITY-MARK"), first(reverted));
  {
    const { value, result } = json(["history", weekly, "--json"]);
    const versions = value?.versions ?? listOf(value);
    ok("history <file> --json 列出版本", value !== null && versions.length > 0, first(result));
  }

  console.log(`Agent parity acceptance: ${passed} passed, ${failures.length} failed.`);
  assert.deepEqual(failures, [], "the agent-parity acceptance checks");
}
