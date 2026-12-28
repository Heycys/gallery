import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { readItems } from "../shared/annotations.mjs";
import { statusOf } from "../shared/note-status.mjs";
import { writeAtomic } from "../shared/files.mjs";

// What gallery check and gallery export say of a document's 批注 whose words or blocks are gone from it, or in several
// places alike (docs/editor.md "Annotations": the check after every write of the file, annotations.mjs).
//
// Before 0.5.0's W7 (the user's D7) Gallery deleted such a one: an Agent
// that rewrote those words saw it vanish from annotations.json without a word, so the edit service kept each deletion (when,
// and each annotation's id, its text and the words it quoted) in the document's state (documents/<file id>/dropped-annotations/,
// src/core/documents/state.mjs; as rewrites.mjs keeps what a reader's edit wrote), for gallery check and gallery export to say
// once. None is deleted now and none kept so: those kept from before are said once still and taken away (takeDropped,
// droppedReportLines; keepDropped writes one only for the tests). One that came back since (in annotations.json again) is not
// said. What they say now is unplacedLines: those the check could not place, kept for the reader to place again or delete,
// said at each command while they stay so.

const maxKept = 20; // deletions kept of each report until a command says them
const ENTRY = /^\d{8}T\d{6}Z-[a-f0-9]{8}\.json$/; // <time>-<random>.json: by name, oldest first
const QUOTED = 80; // how much of a text or a quote a line shows

// A document's folder of them: `folder` where its state store says, else <state>/dropped-annotations/<slug> (`stateDirectory`: the tests').
const folderOf = ({ folder = null, stateDirectory, slug }) => folder ?? path.join(stateDirectory, "dropped-annotations", slug);

/** An annotation as a deletion keeps it: its id, its text and what it quoted ({ id, text, quote, kind }). */
export const droppedOf = (item) => ({ id: item.id, text: item.text, quote: item.anchor?.quote ?? "", kind: item.anchor?.kind ?? "text" });

/** Keep a deletion: `items` the annotations deleted (droppedOf's), `time` an ISO time (as the edit service did before W7: the tests' old entries). */
export async function keepDropped({ folder: given = null, stateDirectory, slug, time, items }) {
  const folder = folderOf({ folder: given, stateDirectory, slug });
  await fs.mkdir(folder, { recursive: true });
  const stamp = time.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  await writeAtomic(path.join(folder, `${stamp}-${randomBytes(4).toString("hex")}.json`), JSON.stringify({ time, items }));
  const names = (await fs.readdir(folder)).filter((name) => ENTRY.test(name)).sort();
  await Promise.all(names.slice(0, Math.max(0, names.length - maxKept)).map((name) => fs.rm(path.join(folder, name), { force: true })));
}

/**
 * The deletions kept of a report, oldest first ({ time, items }), taken away: each is said once.
 * The annotations the report's annotations.json holds again are left out of them, and a deletion
 * left with none, out. `notes`: that annotations.json (a folder's document's, its state's: src/core/documents/state.mjs), with
 * `folder`; none: none of them is back.
 */
export async function takeDropped({ folder: given = null, notes = null, stateDirectory, slug }) {
  const folder = folderOf({ folder: given, stateDirectory, slug });
  const names = (await fs.readdir(folder).catch(() => [])).filter((name) => ENTRY.test(name)).sort();
  if (names.length === 0) return [];
  const back = new Set(readItems(notes ? await fs.readFile(notes, "utf8").catch(() => "") : "").map((item) => item.id));
  const entries = [];
  for (const name of names) {
    const file = path.join(folder, name);
    try {
      const entry = JSON.parse(await fs.readFile(file, "utf8"));
      const items = Array.isArray(entry?.items) ? entry.items.filter((item) => typeof item?.id === "string" && !back.has(item.id)) : [];
      if (typeof entry?.time === "string" && items.length) entries.push({ time: entry.time, items });
    } catch {}
    await fs.rm(file, { force: true }).catch(() => {}); // locked (EPERM, EBUSY): said again next time, nothing stops
  }
  return entries;
}

// A time as the Agent reads it next to its own: the hour and minute here, the day too when it is not today.
const when = (time, today = new Date()) => {
  const date = new Date(time);
  const two = (value) => String(value).padStart(2, "0");
  const clock = `${two(date.getHours())}:${two(date.getMinutes())}`;
  return date.toDateString() === today.toDateString() ? clock : `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${clock}`;
};
// A text on one line, cut short.
const short = (text) => {
  const line = String(text ?? "").replace(/\s+/g, " ").trim();
  return JSON.stringify(line.length > QUOTED ? `${line.slice(0, QUOTED - 1)}…` : line);
};

/**
 * What a deletion says (`items`: droppedOf's) in the dev server's log, and the commands' lines for
 * one (`time` given): of report `slug`'s annotations.json (`file`), each annotation its id, its text
 * and the words it was on.
 */
export function droppedLines(file, { time = null, items }, { today = new Date() } = {}) {
  const shown = path.resolve(file); // as the system writes it: an Agent uses it as it is
  const count = `${items.length} 批注 (annotation${items.length === 1 ? "" : "s"})`;
  return [
    `annotations ${shown}: ${time ? `at ${when(time, today)}, ` : ""}Gallery deleted ${count} whose words are gone from the document (rewritten or deleted):`,
    ...items.map(({ id, text, quote, kind }) => `  ${id} ${short(text)} on ${kind === "blocks" ? "the blocks " : ""}${short(quote)}`),
  ];
}

/**
 * What the commands print of the deletions kept of report `slug` (takeDropped's entries): each one's
 * lines, then what to do of them. None: nothing.
 */
export function droppedReportLines(file, entries, { today = new Date() } = {}) {
  if (!entries.length) return [];
  return [
    ...entries.flatMap((entry) => droppedLines(file, entry, { today })),
    "  they were the reader's: say in your hand-off which your edit carried out and which you left, and never write them back",
  ];
}

/**
 * What the commands print of a document's 批注 the check could not place (`notes`: annotations.mjs unplaced's { lost,
 * ambiguous }, those not done), of its annotations.json (`file`): each kind's line, each annotation its id, its text and the
 * words it was on (and, a Markdown file's, `last`: the lines of the file it was last at), then what to do of them. None: nothing. Said at each command while they stay so: the reader's, kept.
 */
export function unplacedLines(file, { lost = [], ambiguous = [] } = {}) {
  if (!lost.length && !ambiguous.length) return [];
  const shown = path.resolve(file);
  const count = (items) => `${items.length} 批注 (annotation${items.length === 1 ? "" : "s"})`;
  const line = ({ id, text, quote, kind, last = null }) => `  ${id} ${short(text)} on ${kind === "blocks" ? "the blocks " : ""}${short(quote)}${last ? ` (last at ${last})` : ""}`;
  return [
    ...(lost.length ? [
      `annotations ${shown}: ${count(lost)} ${lost.length === 1 ? "no longer finds where it was (its" : "no longer find where they were (their"} words rewritten or deleted): Gallery keeps ${lost.length === 1 ? "it" : "them"}, for the reader to place again or delete in Gallery:`,
      ...lost.map(line),
    ] : []),
    ...(ambiguous.length ? [
      `annotations ${shown}: ${count(ambiguous)} ${ambiguous.length === 1 ? "finds its" : "find their"} words in several places alike and cannot tell which: the reader picks one in Gallery:`,
      ...ambiguous.map((item) => `${line(item)} (${item.count} places)`),
    ] : []),
    "  they are the reader's: say in your hand-off which your edit carried out (gallery notes done <file> <id>… marks them); never delete them or write them back",
  ];
}

/**
 * What the commands print of where a document's 批注 stand (W7, as a plain page's W6: ../shared/note-status.mjs), of its
 * annotations.json's text (`notes`) and its file (`file`, as the line names it): one line, how many are open (gallery notes lists
 * them) and are resolved (已完成: an Agent said it acted on them, or the reader marked them so); none where none is open.
 */
export function standingLines(file, notes) {
  const items = readItems(notes ?? "");
  const count = (status) => items.filter((item) => statusOf(item) === status).length;
  const [open, resolved] = [count("open"), count("resolved")];
  if (open === 0) return [];
  const said = [
    `${open} open (gallery notes <file> lists ${open === 1 ? "it" : "them"}; gallery notes done <file> <id>… marks those you acted on)`,
    resolved ? `${resolved} completed` : "",
  ].filter(Boolean);
  return [`annotations ${path.resolve(file)}: ${said.join(", ")}`];
}
