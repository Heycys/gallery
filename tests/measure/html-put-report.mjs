import fs from "node:fs";
import path from "node:path";

// the tables of a run (run-corpus.mjs's folder; more folders or record files after it): by corpus group, by
// kind of edit, and the commits that lost an untouched unit's bytes or were refused, for the design record.
const inputs = process.argv.slice(2);
const records = [];
for (const input of inputs) {
  const files = fs.statSync(input).isDirectory() ? fs.readdirSync(input).filter((n) => n.endsWith(".json")).map((n) => path.join(input, n)) : [input];
  for (const file of files) for (const r of JSON.parse(fs.readFileSync(file, "utf8"))) records.push(r);
}
const commits = records.filter((r) => !r.session && !r.error && r.whole);
const groupOf = (doc) => doc.split("/")[0];
const kindOf = (label) => {
  if (label.startsWith("G2")) return `type in ${/\((\w+)\)/.exec(label)?.[1] ?? "?"}`;
  if (label.startsWith("A ")) return "annotate (name a block)";
  if (label === "delete (to undo)") return "remove";
  if (label === "undo delete") return "undo a delete";
  return label.split(" ").at(-1);
};
const median = (list) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] : 0);
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : "-");
function table(keyOf, title) {
  const groups = new Map();
  for (const r of commits) {
    const key = keyOf(r);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  console.log(`\n### ${title}\n`);
  console.log("| | 文档 | 提交 | 逐处写回 | 拒绝 | 视图一致 | 行（整份→逐处） | 字节（整份→逐处） | 每次的行，中位（整份→逐处） | 没碰的叶块 | 字节变了（整份/逐处） | 耗时 ms 中位/最大 |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|---|");
  const rows = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  const all = ["合计", commits];
  for (const [key, list] of [...rows, all]) {
    const ok = list.filter((r) => !r.refused);
    const sum = (f) => ok.reduce((n, r) => n + f(r), 0);
    console.log(`| ${key} | ${new Set(list.map((r) => r.doc)).size} | ${list.length} | ${ok.length} (${pct(ok.length, list.length)}) | ${list.length - ok.length} | ${ok.filter((r) => r.sameView).length} | ${sum((r) => r.whole.lines)} → ${sum((r) => r.inplace.lines)} | ${sum((r) => r.whole.bytes)} → ${sum((r) => r.inplace.bytes)} | ${median(ok.map((r) => r.whole.lines))} → ${median(ok.map((r) => r.inplace.lines))} | ${sum((r) => r.untouched)} | ${sum((r) => r.lostWhole ?? 0)} / ${sum((r) => r.lostInplace ?? 0)} | ${median(ok.map((r) => r.ms))} / ${Math.max(0, ...ok.map((r) => r.ms))} |`);
  }
}
table((r) => groupOf(r.doc), "按语料");
table((r) => kindOf(r.label), "按操作");
const steps = {};
for (const r of commits.filter((r) => !r.refused)) {
  const top = (r.steps ?? []).reduce((best, step) => (["token", "tags", "frame", "unit", "top"].indexOf(step) > ["token", "tags", "frame", "unit", "top"].indexOf(best) ? step : best), "token");
  steps[top] = (steps[top] ?? 0) + 1;
}
console.log(`\n每次提交用到的最高一级：${JSON.stringify(steps)}`);
console.log(`验证轮数：中位 ${median(commits.filter((r) => !r.refused).map((r) => r.rounds))}，最多 ${Math.max(0, ...commits.map((r) => r.rounds ?? 0))}`);
console.log(`整份写回重新打开不等于目标视图的：${commits.filter((r) => !r.wholeReopensAsTarget).length}`);
console.log("\n### 拒绝的和丢了没碰的块的字节的提交\n");
for (const r of commits) if (r.refused || r.lostInplace > 0) console.log(`- ${r.doc} ${r.label}：${r.refused ? `拒绝（${r.refused}）` : `丢 ${r.lostInplace} 块（怀疑 ${r.suspectInplace}）`}，${(r.steps ?? []).join(" ")}`);
const errors = records.filter((r) => r.error);
console.log(`\n出错（页面操作本身抛错，不是写回）：${errors.length}`);
for (const r of errors.slice(0, 10)) console.log(`- ${r.doc} ${r.label}: ${r.error}`);
const sessions = records.filter((r) => r.session);
const withWhole = sessions.filter((r) => r.whole);
console.log(`\n一串随机结构操作以后，文件对原文（${withWhole.length} 串）：整份写回 ${withWhole.reduce((n, r) => n + r.whole.lines, 0)} 行，逐处写回 ${withWhole.reduce((n, r) => n + r.inplace.lines, 0)} 行`);
const byGroup = new Map();
for (const r of withWhole) {
  const g = groupOf(r.doc);
  const entry = byGroup.get(g) ?? { n: 0, whole: 0, inplace: 0 };
  entry.n++;
  entry.whole += r.whole.lines;
  entry.inplace += r.inplace.lines;
  byGroup.set(g, entry);
}
for (const [g, e] of byGroup) console.log(`- ${g}：${e.n} 串，整份 ${e.whole} 行，逐处 ${e.inplace} 行`);
const lostUncoupled = commits.filter((r) => !r.refused && r.lostInplace > 0 && !r.coupled && !/move/i.test(r.op ?? ""));
console.log(`\n三项：正确写回 ${commits.filter((r) => !r.refused && r.sameView).length}/${commits.length}，安全拒绝 ${commits.filter((r) => r.refused).length}，静默损坏（逐处写回的文件打开不是整份写回的视图）${commits.filter((r) => !r.refused && !r.sameView).length}；没碰的块丢了字节、又不在固有耦合里的：${lostUncoupled.length}`);
for (const r of lostUncoupled.slice(0, 20)) console.log(`- ${r.doc} ${r.label}: ${(r.lostPieces ?? []).join(" | ").slice(0, 300)}`);
