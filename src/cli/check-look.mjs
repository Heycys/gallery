// gallery check's look (./gallery-file.mjs checkGalleryFiles; docs/render.md "Quality check"): of a Gallery document named that passes the quick
// checks, the blocks of the kinds looked at (registry.mjs LOOKED: the cards and the whole blocks, every kind of
// those two categories but an icon) added or changed since the last look are opened in the system's Chrome or Edge,
// headless, at a desktop's width and a phone's (LOOK_WIDTHS), with gallery qa's engine (./qa.mjs lookAt, `only`
// those blocks): its checks of them (a chart that drew nothing, its text cut or outside its card, a picture that
// did not load, the page wider than the window, words past their box or cut in a whole block, texts over each
// other…) and a picture of each block at each width, listed for the Agent to open and judge (the user's
// 2026-12-04: a new or changed card or whole block is looked at by default, nothing else is). A change of text
// alone (paragraphs, headings, lists, quotes, formulas, code, tables, Sheets) opens no browser. Nothing of the
// document is written: its page is made in memory as an export makes it (pipeline.mjs lookPage: natural HTML the
// kit's, a stand-in id for each block that has none, STAND_IN), written only into the look's own folder, look/ in the
// document's qa folder (its state folder's, documents/<file id>/qa/: ./gallery-file.mjs lookAtFiles; its pictures, flagged/ those
// of the places a check flagged; emptied each look, the page taken away after it), never as an export, and no id goes into the file.
// What was looked at is kept in its looked.json: each block by its key (its markup and that of the blocks it
// stands in, without their ids, lookedBlocks), with what may restyle any of them (the document's own <script> and
// <style>, the stamps of the custom blocks it holds instances of); a block a look found failing, or could not
// verify, is not kept, and is looked at again. A block gallery qa's own last look saw as it is now (its baseline,
// blocks.json beside it) counts as looked at too. A first check of a document looks at all its blocks of those kinds.
// With no browser on the machine the look is said once (UNVERIFIED, those blocks kept as looked at so that it is not
// said again for them); a browser that does not start is said and tried again by the next check. Neither fails the
// check.
import fs from "node:fs/promises";
import path from "node:path";
import { LOOKED } from "../editor/components/registry.mjs";
import { addBlockIds, shownSource } from "../editor/source.mjs";
import { scan } from "../editor/source/blocks.mjs";
import { lookPage } from "../render/pipeline.mjs";
import { sha256 } from "../shared/files.mjs";
import { LOOKS } from "../shared/qa-levels.mjs";
import { findBrowser, lookingArguments, startBrowser } from "../transfer/browser.mjs";
import { blocksOf, packageStamps, pageOf, readBaseline } from "./qa-baseline.mjs";
import { ADVICE, findingLevel, lookAt, placeOf, sourceIndex, startFailure } from "./qa.mjs";

// The ids a look gives, in memory, the blocks that have none yet (an id an export gives is random: shared/ids.mjs).
export const STAND_IN = "ge-look-";
// The widths a look opens the page at: a desktop's and a phone's (gallery qa's own windows of them).
export const LOOK_WIDTHS = [1024, 360];
const WINDOWS = LOOKS.filter((look) => !look.laptop && LOOK_WIDTHS.includes(look.width));

// "N blocks", the word not a string of its own (an engine names no component: tests/unit/engine-names.mjs).
const blockCount = (count) => `${count} block${count === 1 ? "" : "s"}`;

/**
 * What a look reads of a document's file (`written`, its text): `text`, the document as its preview shows it
 * (shownSource) with every block given an id, those with none a stand-in (STAND_IN), at the file's own lines;
 * `looked`, its blocks of the kinds looked at (LOOKED), each { id, own: whether the file holds that id, key, hash
 * (blocksOf's, gallery qa's), tag, package }, in the file's order, `key` naming it as it stands: its own markup and
 * that of each block it stands in, without their ids (blocksOf's `bare`), so that a block given an id since, or moved
 * among the same blocks, is the one looked at, and one moved into a column or edited is not; `tags`, every block's
 * tag (id -> "figure.doc-figure"); `whole` and `drawn`, the ids of the whole blocks and of the figure cards, whose
 * words the look reads (lookAt); `page` and `packages`, what may restyle any of them (pageOf, packageStamps).
 */
export function lookedBlocks(written) {
  let count = 0;
  const { text } = addBlockIds(shownSource(written).text, () => `${STAND_IN}${count++}`);
  const blocks = blocksOf(text);
  const kinds = new Map();
  for (const unit of scan(text).units) if (unit.blockId && !kinds.has(unit.blockId)) kinds.set(unit.blockId, unit.kind);
  const keyOf = (id) => {
    const parts = [];
    for (let at = id; at !== null && at !== undefined && blocks.has(at); at = blocks.get(at).parent) parts.push(blocks.get(at).bare);
    return sha256(parts.join(">")).slice(0, 16);
  };
  const looked = [...blocks].filter(([id]) => LOOKED.has(kinds.get(id)))
    .map(([id, block]) => ({ id, own: !id.startsWith(STAND_IN), key: keyOf(id), hash: block.hash, tag: block.tag, package: block.package }));
  return {
    text,
    looked,
    tags: new Map([...blocks].map(([id, { tag }]) => [id, tag])),
    whole: [...blocks].filter(([, { whole }]) => whole).map(([id]) => id),
    drawn: [...blocks].filter(([, { figure }]) => figure).map(([id]) => id),
    page: pageOf(text),
    packages: packageStamps(text),
  };
}

/**
 * What qa/<slug>/looked.json holds (`text`, null when there is none): { seen: Set of the keys of the blocks looked
 * at, page: pageOf the document then, packages: its packages' stamps then }, or null when it holds none of that.
 */
export function readLooked(text) {
  if (text === null || text === undefined) return null;
  try {
    const { seen, page, packages } = JSON.parse(text) ?? {};
    if (!Array.isArray(seen)) return null;
    return {
      seen: new Set(seen.filter((key) => typeof key === "string")),
      page: typeof page === "string" ? page : null,
      packages: packages && typeof packages === "object" && !Array.isArray(packages) ? packages : {},
    };
  } catch {
    return null;
  }
}

/**
 * The blocks of a document (`state`, lookedBlocks') to look at: those no look saw as they are now. Seen: a block
 * whose key the last look kept (`memory`, readLooked's), the document's own script and style as they were then and,
 * for an instance, its package's stamp; or one gallery qa's own last look saw (`baseline`, readBaseline's, not one the
 * export or the preview wrote, whose cards no look has seen) with the same id and hash, not left unseen or moved by
 * it, its script and style and its package as they were (a baseline of an earlier version that kept neither: as they
 * were). In the file's order.
 */
export function blocksToLook(state, memory = null, baseline = null) {
  const qa = baseline && !baseline.from && (baseline.page === undefined || baseline.page === state.page) ? baseline : null;
  const kept = (block) => Boolean(memory) && memory.page === state.page && memory.seen.has(block.key)
    && (!block.package || memory.packages[block.package] === state.packages[block.package]);
  const qaSaw = (block) => Boolean(qa) && block.own && qa.blocks[block.id] === block.hash && !qa.unseen.includes(block.id) && !qa.moved.includes(block.id)
    && (!block.package || !qa.packages || qa.packages[block.package] === state.packages[block.package]);
  return state.looked.filter((block) => !kept(block) && !qaSaw(block));
}

/**
 * What qa/<slug>/looked.json is to hold after a look (`state`, lookedBlocks'; `pending`, blocksToLook's; `done`, the
 * ids of those of them now looked at): every block of the document seen before and not to look at, and those done.
 */
export function nextLooked(state, pending, done) {
  const left = new Set(pending.filter((block) => !done.includes(block.id)).map((block) => block.id));
  const seen = [...new Set(state.looked.filter((block) => !left.has(block.id)).map((block) => block.key))];
  return { seen, page: state.page, packages: state.packages };
}

// Where a document's look keeps what it looked at, and its pictures: its `qa` folder (a Gallery document that is one .html keeps
// them in its own state folder, documents/<file id>/qa/, or, with no file id, in the system's temporary folder by its path:
// ./gallery-file.mjs lookAtFiles).
const recordOf = (qa) => path.join(qa, "looked.json");
const folderOf = (qa) => path.join(qa, "look"); // not check/: gallery page check's

async function remember(value, qa) {
  try {
    await fs.mkdir(path.dirname(recordOf(qa)), { recursive: true });
    await fs.writeFile(recordOf(qa), `${JSON.stringify(value)}\n`);
  } catch {} // not kept: the next check looks at them again
}

/** A block as a look's lines name it: its line in the file, its tag, and its id when the file holds one. */
export function blockSaid(block, index) {
  const line = index.blocks.get(block.id);
  return `${line ? `${index.name}:${line}` : index.name} ${block.tag}${block.own ? ` ${block.id}` : ""}`;
}

/**
 * The look at the blocks added or changed since the last look of each of `reports` (./gallery-file.mjs checkGalleryFiles', each
 * named and passing the quick checks; `written`: its file's text, `qa` its look's folder, `fileName` its file's name, `documents`
 * what its page is made with). Resolves to { failures: slug -> the messages of what the
 * look found failing, lines: what it says besides (each document's blocks with their pictures, its warnings as
 * 提示 lines with what to do, what it could not verify), pictures: how many pictures of blocks it lists, unverified:
 * whether something was not looked at }.
 */
export async function lookAtChanged(reports) {
  const result = { failures: new Map(), lines: [], pictures: 0, unverified: false };
  const plans = [];
  for (const report of reports) {
    const state = lookedBlocks(report.written ?? report.html);
    if (!state.looked.length) continue;
    const memory = readLooked(await fs.readFile(recordOf(report.qa), "utf8").catch(() => null));
    const baseline = readBaseline(await fs.readFile(path.join(report.qa, "blocks.json"), "utf8").catch(() => null));
    const pending = blocksToLook(state, memory, baseline);
    // Its file's own name, its page made with its own place (`documents`).
    if (pending.length) plans.push({ slug: report.slug, state, pending, index: sourceIndex(state.text, report.fileName), qa: report.qa, documents: report.documents });
  }
  if (!plans.length) return result;
  const named = (plan) => `${plan.pending.slice(0, 6).map((block) => blockSaid(block, plan.index)).join(", ")}${plan.pending.length > 6 ? ", …" : ""}`;
  const unverified = (plan, why) => {
    result.unverified = true;
    result.lines.push(`UNVERIFIED ${plan.slug}: ${why}: ${blockCount(plan.pending.length)} added or changed not looked at (${named(plan)}); say so in the handoff`);
  };
  const executablePath = findBrowser();
  if (!executablePath) {
    // Said once: kept as looked at, so that the next check does not say it again for the same blocks.
    for (const plan of plans) {
      unverified(plan, "no Chrome, Edge or Chromium found (GALLERY_BROWSER=<its executable> picks one)");
      await remember(nextLooked(plan.state, plan.pending, plan.pending.map((block) => block.id)), plan.qa);
    }
    return result;
  }
  // The pages made while the browser starts.
  const starting = startBrowser({ executablePath, args: lookingArguments(), offline: true }).then((browser) => ({ browser }), (error) => ({ error }));
  for (const plan of plans) {
    plan.folder = folderOf(plan.qa);
    plan.file = path.join(plan.folder, "page.html");
    try {
      const page = await lookPage(plan.slug, plan.state.text, { ...plan.documents, workspace: null });
      await fs.rm(plan.folder, { recursive: true, force: true });
      await fs.mkdir(path.join(plan.folder, "flagged"), { recursive: true });
      await fs.writeFile(plan.file, page);
    } catch (error) {
      plan.error = error;
    }
  }
  const started = await starting;
  if (started.error) {
    for (const plan of plans) unverified(plan, `the browser ${executablePath} did not start (${startFailure(started.error)}); gallery check tries again next time`);
    await Promise.all(plans.map((plan) => fs.rm(plan.file, { force: true }).catch(() => {})));
    return result;
  }
  try {
    for (const plan of plans) {
      if (plan.error) {
        unverified(plan, `its page could not be made (${String(plan.error.message).split("\n")[0].slice(0, 200)})`);
        continue;
      }
      await lookAtPlan(plan, started.browser.browser, result);
    }
  } finally {
    await started.browser.close();
  }
  return result;
}

// One document's look (lookAtChanged's plan), its lines and failures into `result`, what it looked at kept.
async function lookAtPlan(plan, browser, result) {
  const { slug, state, pending, index, folder, file, qa } = plan;
  const ids = pending.map((block) => block.id);
  const out = { flagged: path.join(folder, "flagged"), blocks: folder, tiles: folder, folders: new Map() };
  const ended = await Promise.allSettled(WINDOWS.map((look) => lookAt(browser, file, look, { out, blocks: ids, whole: state.whole, drawn: state.drawn, only: new Set(ids) })));
  await fs.rm(file, { force: true }).catch(() => {});
  const looks = ended.map((own, at) => (own.status === "fulfilled" ? { ...WINDOWS[at], ...own.value }
    : { ...WINDOWS[at], findings: [{ kind: "unverified", what: `the look ended early: ${own.reason?.message ?? own.reason}`, anchor: null, shot: null, seen: false, state: "" }], counts: null, pictures: [] }));
  // A place a stand-in id names is named by its line and tag (the file holds no such id).
  const placeSaid = (anchor) => placeOf(anchor, index).replace(/ \[data-block-id="(ge-look-\d+)"\]/, (_, id) => (state.tags.get(id) ? ` ${state.tags.get(id)}` : ""));
  // The findings by level, kind and place (one finding of two widths, in their words: qa's describeLooks), each with
  // the picture of the narrowest width it was flagged at, where a layout's trouble shows most.
  const groups = new Map(); // level|kind|place -> { level, kind, place, said: words -> labels, picture: { width, file } }
  const notDone = new Set(); // the blocks a failure or a place not verified is in
  let none = false; // a failure or a place not verified that no block holds: none is done
  for (const look of looks) {
    const label = look.label ?? String(look.width);
    for (const finding of look.findings) {
      const level = findingLevel(finding, look.width);
      if (level === "info") continue;
      if (level === "fail" || level === "unverified") {
        const held = (finding.anchor?.blocks ?? []).filter((id) => ids.includes(id));
        if (held.length) for (const id of held) notDone.add(id);
        else none = true;
      }
      const place = placeSaid(finding.anchor);
      const key = `${level}|${finding.kind}|${place}`;
      if (!groups.has(key)) groups.set(key, { level, kind: finding.kind, place, said: new Map(), picture: null });
      const group = groups.get(key);
      const words = `${finding.state ? `[${finding.state}] ` : ""}${finding.what}`;
      if (!group.said.has(words)) group.said.set(words, []);
      if (!group.said.get(words).includes(label)) group.said.get(words).push(label);
      const file = finding.shot === null ? null : look.pictures.find((own) => own.shot === finding.shot)?.file;
      if (file && (!group.picture || look.width < group.picture.width)) group.picture = { width: look.width, file };
    }
  }
  // Each block with its pictures, a desktop's first; one with no id in the file named by its line.
  result.lines.push(`look ${slug}: ${blockCount(pending.length)} added or changed since the last look (cards and whole blocks), pictured at ${LOOK_WIDTHS.join(" and ")}px:`);
  const taken = new Set();
  for (const block of pending) {
    const files = [];
    for (const look of looks) {
      for (const own of look.pictures.filter((picture) => picture.block === block.id && !picture.part)) {
        let file = own.file;
        const line = index.blocks.get(block.id);
        if (!block.own && line) {
          let name = `${look.label ?? look.width}-line${line}`;
          for (let more = 2; taken.has(name); more += 1) name = `${look.label ?? look.width}-line${line}-${more}`;
          taken.add(name);
          const target = path.join(path.dirname(file), `${name}.png`);
          file = await fs.rename(own.file, target).then(() => target, () => own.file);
        }
        files.push(file);
      }
    }
    result.pictures += files.length;
    result.lines.push(`  ${blockSaid(block, index)}: ${files.length ? files.join(", ") : "shown at neither width (a reader does not see it)"}`);
  }
  for (const group of groups.values()) {
    const words = [...group.said].map(([own, labels]) => `${labels.join(", ")}px: ${own}`).join("; ");
    const said = `${group.place}: ${words}${group.picture ? `; picture ${group.picture.file}` : ""}`;
    if (group.level === "fail") {
      result.failures.set(slug, [...(result.failures.get(slug) ?? []), `${said}${ADVICE[group.kind] ? `. ${ADVICE[group.kind]}` : ""}`]);
    } else if (group.level === "warn") {
      result.lines.push(`提示：${slug} ${said}`);
      if (ADVICE[group.kind]) result.lines.push(`  ${ADVICE[group.kind]}`);
    } else {
      result.unverified = true;
      result.lines.push(`UNVERIFIED ${slug} ${said}; gallery check looks again next time, say so in the handoff if it stays`);
    }
  }
  const done = none ? [] : ids.filter((id) => !notDone.has(id));
  if (done.length) await remember(nextLooked(state, pending, done), qa);
}
