import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { instrument } from "../../src/editor/source.mjs";
import { createDocumentService, sharedDocumentService } from "../../src/server/document-service.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";

// What a server keeps of each save it answered (docs/folders.md "Saving a large file again and again", docs/editor.md "Commits"; md-save-memory,
// 2026-12-16): a commit's answer carries no `text` (the whole text its pages see after it, which no page reads: 3.9 MB of a
// Markdown file of 1 MB, kept among the receipts in memory and on disk, the server some 2.7 MB larger for each save), sent again
// it is the same answer; and the DocumentService's receipts in memory are kept as their JSON (a copy of the answer's own: its
// strings were slices of the whole text the commit wrote, each holding all of it, 2.6 MB a save at 1 MB), held to their weight
// as well as their number, the oldest let go (still answered from the file's receipts folder), the newest kept whatever it weighs.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-receipt-weight-")));

// ---------- a commit's answer: no text, the same sent again, none on disk either ----------
{
  const root = path.join(temporary, "notes");
  await fs.mkdir(root, { recursive: true });
  const PLAN = "# 计划\n\n第一段，原来的字，**粗**。\n\n第二段有 *强调* 和 `code`。\n\n- 项一\n- 项二\n";
  await fs.writeFile(path.join(root, "plan.md"), PLAN);
  const runtime = createFolderRuntime({ id: "fp-rcpt01", root, state: path.join(temporary, "state"), watch: false, token: "a".repeat(32), logger: { warn() {}, info() {} } });
  await runtime.ready;
  const edits = runtime.edits();
  const slug = runtime.store().list().find((doc) => doc.path === "plan.md").id;
  const report = await edits.read(slug);
  const { map } = instrument(report.text);
  edits.opened(report.text, slug);
  const block = map.blocks.find((each) => each.tag === "p" && each.self);
  const unit = map.units[block.unit];
  const ref = { key: block.unit, id: unit.blockId, hash: unit.hash, open: block.unit, openHash: unit.hash };
  const body = { slug, opening: map.version, known: report.version, request: "receiptweight01", texts: [{ key: `b${block.id}`, block: { unit: ref, self: true, before: block.inner }, parts: [{ keep: true, html: `${block.inner}ab` }] }], units: [], touch: [ref], pageIds: map.units.map((each) => each.blockId).filter(Boolean) };
  const [status, answer] = await edits.answer("commit", body);
  assert.equal(status, 200, JSON.stringify(answer));
  assert.deepEqual([answer.ok, answer.wrote, answer.texts.map((entry) => entry.status)], [true, true, ["applied"]]);
  assert.equal(await fs.readFile(path.join(root, "plan.md"), "utf8"), PLAN.replace("**粗**。", "**粗**。ab"), "written");
  assert.ok(!("text" in answer), `no text in the answer: ${Object.keys(answer)}`);
  assert.equal(answer.version, (await edits.read(slug)).version, "its version the one its pages see");
  assert.ok(answer.file && answer.hashes, "the rest as before: the file's facts of the units it changed, their hashes");
  const [again, repeated] = await edits.answer("commit", body);
  assert.equal(again, 200);
  assert.deepEqual({ ...repeated, again: undefined }, { ...answer, again: undefined }, "sent again: the same answer");
  assert.equal(repeated.again, true);
  assert.equal(await fs.readFile(path.join(root, "plan.md"), "utf8"), PLAN.replace("**粗**。", "**粗**。ab"), "written once");
  await edits.drain?.();
  await sharedDocumentService().idle();
  const folder = createDocumentStates().for(slug).receipts;
  const kept = await fs.readFile(path.join(folder, "receiptweight01.json"), "utf8");
  assert.ok(!JSON.parse(kept).answer.text && kept.length < 4000, `kept on disk without it: ${kept.length} characters`);
  await runtime.close?.();
}

// ---------- the receipts in memory held to their weight ----------
{
  const service = createDocumentService({ data: path.join(temporary, "data"), receiptMemory: 100_000 });
  const answerOf = (n, size = 20_000) => ({ ok: true, n, words: "字".repeat(size) }); // some 40 KB each by its JSON (two bytes a character)
  for (let n = 0; n < 10; n++) service.keep("file-a", `memory0${n}`, "digest", answerOf(n));
  assert.equal(await service.answered("file-a", "memory00", "digest"), null, "the oldest let go");
  assert.equal(await service.answered("file-a", "memory07", "digest"), null, "past the weight: let go");
  assert.equal((await service.answered("file-a", "memory08", "digest")).again.n, 8, "two of 40 KB within 100 KB");
  assert.equal((await service.answered("file-a", "memory09", "digest")).again.n, 9);
  // One heavier than all of it: kept alone, whatever it weighs.
  service.keep("file-a", "memoryheavy", "digest", answerOf(99, 200_000));
  assert.equal((await service.answered("file-a", "memoryheavy", "digest")).again.n, 99, "the newest kept whatever it weighs");
  assert.equal(await service.answered("file-a", "memory09", "digest"), null, "the one before it let go");
  // With a receipts folder: let go of in memory, answered from there (the newest RECEIPTS_KEPT of it, as before).
  const folder = path.join(temporary, "receipts-b");
  for (let n = 0; n < 10; n++) service.keep("file-b", `ondisk0${n}`, "digest", answerOf(n), folder);
  await service.idle();
  for (const n of [0, 5, 9]) assert.equal((await service.answered("file-b", `ondisk0${n}`, "digest", folder)).again.n, n, `ondisk0${n} answered from its folder`);
  assert.ok((await service.answered("file-b", "ondisk00", "other", folder)).refused, "with other contents: refused, as before");
  // A small answer: as many kept as before (RECEIPTS_IN_MEMORY).
  for (let n = 0; n < 300; n++) service.keep("file-c", `small${String(n).padStart(4, "0")}`, "digest", { ok: true, n });
  assert.equal((await service.answered("file-c", "small0000", "digest")).again.n, 0, "small ones: all 300 kept");
  // Kept as its JSON: none of the answer itself (a piece of a whole text, a slice of it, held no more), what JSON says of it.
  const whole = `<main>${"一段话。".repeat(50_000)}</main>`;
  const answer = { ok: true, file: { para0001: { blocks: [{ inner: whole.slice(6, 30) }] } }, gone: undefined };
  service.keep("file-d", "copied01", "digest", answer);
  answer.file.para0001.blocks[0].inner = "changed";
  answer.more = true;
  const copied = (await service.answered("file-d", "copied01", "digest")).again;
  assert.deepEqual(copied, { ok: true, file: { para0001: { blocks: [{ inner: whole.slice(6, 30) }] } }, again: true }, "the answer as it was kept, as its JSON reads");
  const first = (await service.answered("file-d", "copied01", "digest")).again;
  first.file.para0001.blocks[0].inner = "mine";
  assert.equal((await service.answered("file-d", "copied01", "digest")).again.file.para0001.blocks[0].inner, whole.slice(6, 30), "each asking its own copy");
  // An answer that is no JSON (none is: every answer is sent as JSON) is kept nowhere and throws nothing.
  const circle = { ok: true };
  circle.self = circle;
  service.keep("file-d", "circular01", "digest", circle);
  assert.equal(await service.answered("file-d", "circular01", "digest"), null);
  await service.close();
}

console.log("receipt-weight: a commit's answer without the text its pages see (the same sent again, none on disk), the receipts in memory kept as their JSON and held to their weight");
