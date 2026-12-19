import fs from "node:fs/promises";
import path from "node:path";
import { choose, open } from "./folder-data.mjs";

// U3b of the unified tables (docs/folders.md "Kinds of a column": "Sorted and filtered by kind"): a CSV sorted from its page
// by its columns' kinds as the server guessed them: 金额 by value (60% before 7, ¥12 a number, 1,234.5 the largest; an empty
// cell last either way), 状态 by its options' order; then the status's options put in another order (another tab's choice,
// the data-table route): the page told `table` and its rows asked for again, sorted by the new order.

export async function folderDataSortKinds(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "sort-kinds");
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "kinds.csv"), "名称,金额,状态\n甲,\"1,234.5\",待发货\n乙,60%,已付款\n丙,¥12,已完成\n丁,7,待发货\n戊,,已付款\n己,300,已完成\n");
  const folder = { root, id: null };
  const frame = await open(t, helpers, folder, "kinds.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  const names = () => frame.evaluate(() => [...document.querySelectorAll(".dv-row:not(.wait)")]
    .sort((a, b) => Number(a.dataset.place) - Number(b.dataset.place))
    .map((row) => row.querySelector('.dv-cell[data-col="0"]')?.textContent ?? ""));
  const shows = async (wanted) => waitFor(t, async () => JSON.stringify(await names()) === JSON.stringify(wanted), 8000);
  const sortBy = async (col, words) => {
    await frame.evaluate((col) => document.querySelector(`.dv-th[data-col="${col}"]`).click(), col);
    await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 4000);
    await choose(frame, words);
  };
  await sortBy(1, "升序");
  t.check(await shows(["乙", "丁", "丙", "己", "甲", "戊"]), "金额 by value: 60%, 7, ¥12, 300, 1,234.5, the empty cell last", JSON.stringify(await names()));
  await sortBy(1, "降序");
  t.check(await shows(["甲", "己", "丙", "丁", "乙", "戊"]), "descending: the empty cell still last", JSON.stringify(await names()));
  await sortBy(2, "升序");
  t.check(await shows(["甲", "丁", "乙", "戊", "丙", "己"]), "状态 by its options' order (待发货, 已付款, 已完成: as they first came)", JSON.stringify(await names()));
  // Another tab puts the options in another order: this page asks for its rows again.
  const answer = await frame.evaluate(async () => {
    const config = JSON.parse(document.getElementById("gallery-data").textContent);
    const column = config.table.columns.find((each) => each.at === 2);
    const byName = Object.fromEntries(column.options.map((option) => [option.name, option]));
    const response = await fetch(`${config.base}/__gallery/folder/data-table`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Gallery-Token": config.token },
      body: JSON.stringify({ slug: config.slug, column: column.id, set: { options: [byName["已完成"], byName["待发货"], byName["已付款"]] } }),
    });
    return response.status;
  });
  t.check(answer === 200, "the options put in another order", String(answer));
  t.check(await shows(["丙", "己", "甲", "丁", "乙", "戊"]), "sorted again by the new order, no reload", JSON.stringify(await names()));
  t.check(t.takeErrors().length === 0, "no page error");
}
