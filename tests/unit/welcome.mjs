import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { globalPlaces } from "../../src/shared/gallery-paths.mjs";
import { markWelcomeSeen, welcomeDue, welcomeOff, welcomeSeen, WELCOME_TOUR } from "../../src/shared/welcome.mjs";

// The welcome tour's mark (src/shared/welcome.mjs; docs/workbench.md "Install Skill and Check for updates", **The welcome tour**):
// kept in the data folder's hints.json (the temporary one workspace-env.mjs sets), beside the other notes the reader closed and
// never in settings.json; due while this machine has not seen the tour's version, never with GALLERY_NO_WELCOME or in a sandbox;
// the mark never lowered, a version from the page no higher than the current one.

const root = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-welcome-"));
const hints = globalPlaces().hints;
const settings = globalPlaces().settings;
const on = { GALLERY_NO_WELCOME: "" };
try {
  await fs.rm(hints, { force: true });
  const settingsBefore = await fs.readFile(settings, "utf8").catch(() => null);
  assert.equal(WELCOME_TOUR, 1, "0.5.0's tour is version 1");
  assert.equal(welcomeSeen(root), 0, "nothing seen without hints.json");
  assert.equal(welcomeDue(root, { env: on }), true, "due on a machine that has not seen it");
  assert.equal(welcomeDue(root, { env: on, sandbox: true }), false, "never in a sandbox");
  for (const value of ["1", "yes", "true"]) assert.equal(welcomeOff({ GALLERY_NO_WELCOME: value }), true, `GALLERY_NO_WELCOME=${value} keeps it away`);
  for (const value of ["", "0", "false", undefined]) assert.equal(welcomeOff({ GALLERY_NO_WELCOME: value }), false, `GALLERY_NO_WELCOME=${value} does not`);
  assert.equal(welcomeDue(root, { env: { GALLERY_NO_WELCOME: "1" } }), false, "never with GALLERY_NO_WELCOME");
  assert.equal(welcomeDue(root), false, "the tests' own environment keeps it away (workspace-env.mjs)");

  // Another note kept beside it, untouched
  await fs.mkdir(path.dirname(hints), { recursive: true });
  await fs.writeFile(hints, `${JSON.stringify({ home: "closed" })}\n`);
  const at = "2026-12-19T10:00:00.000Z";
  assert.equal(await markWelcomeSeen(root, { at }), 1, "marked with the current version");
  const kept = JSON.parse(await fs.readFile(hints, "utf8"));
  assert.deepEqual(kept, { home: "closed", welcomeTour: { version: 1, at } }, "hints.json: welcomeTour { version, at }, the other notes kept");
  assert.equal(await fs.readFile(settings, "utf8").catch(() => null), settingsBefore, "settings.json untouched");
  assert.equal(welcomeSeen(root), 1);
  assert.equal(welcomeDue(root, { env: on }), false, "not due once seen");

  // A page's version: never above the current one, never lowering what is kept
  assert.equal(await markWelcomeSeen(root, { version: 99 }), 1, "a version above the current one is the current one");
  await fs.writeFile(hints, `${JSON.stringify({ welcomeTour: { version: 5, at } })}\n`);
  assert.equal(await markWelcomeSeen(root, { version: 1 }), 5, "a later tour's mark is never lowered");
  assert.equal(welcomeDue(root, { env: on }), false);
  // A mark in another shape counts as none
  for (const odd of ["seen", true, [1], { version: "1" }, { version: 0 }, { version: 1.5 }]) {
    await fs.writeFile(hints, `${JSON.stringify({ welcomeTour: odd })}\n`);
    assert.equal(welcomeSeen(root), 0, `${JSON.stringify(odd)} is no mark`);
  }
  await fs.writeFile(hints, "not json");
  assert.equal(welcomeDue(root, { env: on }), true, "a hints.json that does not parse: due");
  assert.equal(await markWelcomeSeen(root), 1);
  assert.equal(JSON.parse(await fs.readFile(hints, "utf8")).welcomeTour.version, 1, "written anew");
} finally {
  await fs.rm(hints, { force: true });
  await fs.rm(root, { recursive: true, force: true });
}
console.log("Checked the welcome tour's mark: in the data folder's hints.json ({ version, at }, the other notes kept, settings.json untouched), due until seen, never in a sandbox or with GALLERY_NO_WELCOME, never lowered, a page's version capped at the current one, a mark of another shape none.");
