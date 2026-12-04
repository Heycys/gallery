import { identityFailures, markedAsInstructions } from "../render/identity-checks.mjs";
import { checkSelectedReports, reportFailures, reportNotes } from "../render/pipeline.mjs";
import { reportsDirectory } from "../shared/paths.mjs";
import { documentDirectory, documentFiles } from "../shared/workspace.mjs";
import { pictureCopies } from "../transfer/browser.mjs";
import { documentArguments, isOption } from "./arguments.mjs";
import { lookAtChanged } from "./check-look.mjs";
import { previewSettled } from "./hand-in.mjs";
import { editingNotes, naturalInMemory, previewDeletions, previewRewrites } from "./natural.mjs";

// gallery check [<slug>...] (./usage.mjs): each named document checked on its own (none named:
// every document of the workspace); the shared kit's regressions live in npm run kit:check. Reads the
// document as its preview shows it (natural HTML made the kit's in memory) and writes none: what an export
// would write of it (the kit's markup, the ids its blocks have not yet) is no business of the Agent's and is
// not said (it invited an export nobody asked for); first, once, what the preview wrote as the kit's markup
// when the reader edited the document, and the 批注 it deleted because their words are gone (the
// workspace server's check of them run first, against the file as it is now). The
// notes to act on first ("fix") come before the others ("note"). A folder holding both doc.html and
// report.html (only by hand) is said: doc.html is the one read. What an Agent used to be told never to do
// to the identity of a document is checked here (src/render/identity-checks.mjs), each failure saying how
// to mend it: a data-block-id that is not an id Gallery made, an id moved from a list item onto the
// paragraph in it, and a document folder whose doc.json says "instructions": true (the 写作偏好 page's
// mark, which hides it from the workspace: found among the root's folders, so a document named so is
// checked too, and none named checks them all). Then, of each document named that passes, the look
// (./check-look.mjs): its cards and whole blocks added or changed since the last look opened in Chrome or
// Edge at a desktop's and a phone's width, what fails there one of its failures, a picture of each of
// them listed for the Agent to open; a change of text alone opens no browser. It ends with what to do
// next: open those pictures, or, with nothing failed, hand the document over (no export, no gallery qa,
// unless the user asks). Exits 1 when a document fails, unless --allow-failures.

/** What gallery check and gallery export say when the workspace has no document yet. */
export const noDocuments = () => `No documents in ${reportsDirectory} yet: gallery new <slug> "<title>" makes one.`;

/**
 * The line gallery check ends with when nothing failed: `pictures`, how many pictures of blocks its look
 * listed (to open before the hand-over); `unverified`, whether something was not looked at; `fix` and
 * `notes`, how many fix and note lines it printed. A fix line is done first (a check that said "hand the
 * document over" under one read as a contradiction to the Agents of 2026-12-04's runs); note lines are
 * advice; a hand-over of a small edit is a sentence or two (their hand-overs ran to three or four paragraphs).
 */
export function doneLine({ pictures = 0, unverified = false, fix = 0, notes = 0 } = {}) {
  if (fix) return `下一步：nothing failed, but first do what the ${fix === 1 ? "fix line above says" : `${fix} fix lines above say`} and run gallery check again`;
  const advice = notes ? ` (the note line${notes === 1 ? "" : "s"} above: advice, change what applies)` : "";
  if (pictures) return `下一步：open the ${pictures === 1 ? "picture" : `${pictures} pictures`} listed under look above and judge each block as a reader sees it; fix what looks wrong and run gallery check again (blocks you did not change are not pictured again), else hand the document over${advice}`;
  return `下一步：nothing failed${advice}: hand the document over${unverified ? ", saying what UNVERIFIED names" : ""}, briefly (a small edit: a sentence or two); no export or gallery qa unless the user asks`;
}

export async function run(argv) {
  // A folder marked "instructions": true is no document to the workspace, so a name of one is not a document's
  // either: it is said here, failing, instead of "not a document".
  const marked = await markedAsInstructions(reportsDirectory);
  const end = argv.indexOf("--");
  const named = argv.filter((argument, at) => (end === -1 || at < end) && !isOption(argument));
  const nameMarked = named.filter((name) => marked.has(name));
  const rest = argv.filter((argument) => !nameMarked.includes(argument));
  const onlyMarked = named.length > 0 && nameMarked.length === named.length;
  const { slugs, options } = onlyMarked ? { slugs: [], options: new Set(argv.includes("--allow-failures") ? ["--allow-failures"] : []) } : await documentArguments({ options: ["--allow-failures"], argv: rest, noneIsAll: true });
  const all = named.length === 0 || argv.includes("--all");
  const everyMarked = all ? [...marked.keys()] : nameMarked;
  if (slugs.length === 0 && everyMarked.length === 0) {
    console.error(noDocuments());
    process.exit(1);
  }
  // The workspace server's check of the 批注 against each file as it is now, first: it runs some
  // 1.9 s after a write, and a check right after the Agent's write said nothing of it.
  await previewSettled(slugs);
  await previewRewrites(slugs);
  await previewDeletions(slugs);
  const { reports, failures } = slugs.length ? await checkSelectedReports(slugs, { prepare: naturalInMemory({ say: false, inStep: true }) }) : { reports: [], failures: new Map() };
  for (const report of reports) {
    const identity = identityFailures(report.written ?? report.html);
    if (identity.length) failures.set(report.slug, [...(failures.get(report.slug) ?? []), ...identity]);
  }
  for (const slug of everyMarked) failures.set(slug, [...(failures.get(slug) ?? []), marked.get(slug)]);
  // The look, of the documents named that pass the quick checks (none named: the quick checks alone, as a check of
  // the whole workspace is no hand-over of one document).
  const look = await lookAtChanged(all ? [] : reports.filter((report) => !failures.has(report.slug)));
  for (const [slug, messages] of look.failures) failures.set(slug, [...(failures.get(slug) ?? []), ...messages]);
  const passed = reports.filter((report) => !failures.has(report.slug));
  for (const report of passed) console.log(`OK   ${report.slug}`);
  for (const slug of slugs) if (documentFiles(documentDirectory(slug, reportsDirectory)).both) console.log(`note ${slug}: both doc.html and report.html: report.html is not read`);
  const said = reportNotes(reports, { copies: pictureCopies() }); // a heavy picture weighed as this machine's export embeds it
  const edited = editingNotes(reports);
  for (const line of look.lines) console.log(line);
  const checked = passed.length + failures.size;
  console.log(`Checked ${checked} document${checked === 1 ? "" : "s"}: ${passed.length} passed, ${failures.size} failed.`);
  await reportFailures(failures, { allow: options.has("--allow-failures") });
  if (failures.size === 0) console.log(doneLine({ ...look, fix: said.fix, notes: said.notes + edited }));
}
