// A workbook on the disk open in the server's own way, for the units of its edits (tests/unit/sheet-write.mjs, sheet-write-excel.mjs).
import fs from "node:fs/promises";
import path from "node:path";
import { limitsOf } from "../../../../src/formats/xlsx/index.mjs";
import { rewriteFile } from "../../../../src/server/document-writes.mjs";
import { createFolderSheets, createSheetBudget } from "../../../../src/server/folder-sheets.mjs";
import { runSheet } from "../../../../src/server/sheet-pool.mjs";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Workbook `bytes` in the new folder `dir`, opened as the server opens it, edited as the route edits it: { file, sheets (the folder's:
 * src/server/folder-sheets.mjs), type(sheet, { C2: "100" }, more) the words of cells, step(id) an undo, window(sheet), shown(sheet,
 * "C2") what a page shows, bytes(), jobs (the workers' so far), said (what the pages were told), hooks (write, made, written, lang, job,
 * warned: what a test does in between; what `made` gives is the write's word of the new file, what `written` gives the write's answer) }.
 */
export async function openDesk(dir, bytes, { name = "报表.xlsx", limits = {}, ...options } = {}) {
  await fs.mkdir(dir);
  const file = path.join(dir, name);
  await fs.writeFile(file, bytes);
  const at = { file, dir, data: path.join(dir, "data"), jobs: [], said: [], hooks: {} };
  // The write as the DocumentService makes it (tests/unit/sheet-readonly.mjs goes through it over HTTP).
  const write = async (docId, plan) => {
    await at.hooks.write?.(plan);
    const made = await rewriteFile(at.file, plan.edit, { expect: plan.expect, digest: plan.expect.digest, heldWait: 20 });
    if (!made) return false;
    plan.written(at.hooks.made?.(made) ?? made);
    return (await at.hooks.written?.()) ?? true;
  };
  at.write = write;
  at.sheets = createFolderSheets({
    fileOf: () => at.file, listening: () => true, lang: () => at.hooks.lang?.() ?? "zh", say: (docId, line) => at.said.push(JSON.parse(line.slice(6))), budget: createSheetBudget(), limits: { ...limitsOf({}), ...limits }, logger: { warn: (line) => at.hooks.warned?.push(line) },
    run: (type, payload, given) => {
      at.jobs.push(type);
      const job = runSheet(type, payload, given);
      const done = at.hooks.job ? job.done.then((answer) => at.hooks.job(type, answer)) : job.done;
      return { ...job, done };
    },
    editing: { write, data: at.data, platform: process.platform, ...options },
  });
  at.type = (sheet, words, more = {}) => at.sheets.edit("doc", { kind: "cells", sheet, version: at.sheets.version("doc"), view: "one", cells: Object.entries(words).map(([address, text]) => ({ ...placeOf(address), text })), ...more });
  at.step = (step, more = {}) => at.sheets.edit("doc", { kind: "step", step, view: "one", ...more });
  at.window = async (sheet = 0) => {
    for (;;) {
      const [, answer] = await at.sheets.rows("doc", { sheet, from: 0, to: 60 });
      if (answer.sheet.done || answer.problem) return answer;
      await wait(5);
    }
  };
  at.shown = async (sheet, address) => {
    const { r, c } = placeOf(address);
    return (await at.window(sheet)).rows.find((each) => each.r === r)?.cells.find((each) => each.c === c)?.t ?? null;
  };
  // (read while an edit runs, a refusal's "before": the server looks for a moment whether the file opens to it alone, and nobody else reads it then)
  at.bytes = async () => {
    for (let tries = 0; ; tries += 1) {
      try {
        return await fs.readFile(at.file);
      } catch (error) {
        if (error.code !== "EBUSY" || tries === 50) throw error;
        await wait(5);
      }
    }
  };
  await at.sheets.page("doc", { view: "one" });
  return at;
}
/** What a page is given of the first `count` sheets of `sheets` (a desk's): their windows (each row's mark with them), extents, cells' cards, a find. */
export async function givenOf(sheets, count) {
  const out = [];
  for (let index = 0; index < count; index += 1) {
    let answer;
    do [, answer] = await sheets.rows("doc", { sheet: index, from: 0, to: 60 });
    while (answer.sheet?.done === false && (await wait(5)) === undefined);
    if (!answer.sheet) {
      out.push(answer.reason); // (a hidden one)
      continue;
    }
    const cards = [];
    for (const each of answer.rows.slice(0, 24)) for (const { c } of each.cells) cards.push((await sheets.cell("doc", { sheet: index, r: each.r, c }))[1]);
    const [, found] = await sheets.find("doc", { sheet: index, q: "1" });
    out.push({ extent: answer.sheet.extent, rows: answer.rows, merges: answer.merges, cards, found: found.hits });
  }
  return out;
}
/** A server of its own that reads desk `at`'s workbook anew; with `write` (the desk's own) one that writes it too, as another program does. */
export const anewOf = (at, { write = null } = {}) => createFolderSheets({ fileOf: () => at.file, listening: () => true, budget: createSheetBudget(), limits: limitsOf({}), editing: { write, data: at.data } });
/** "C2" as { r, c }, from 0. */
export const placeOf = (address) => {
  const [, letters, digits] = /^([A-Z]+)(\d+)$/.exec(address);
  return { r: Number(digits) - 1, c: [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1 };
};
