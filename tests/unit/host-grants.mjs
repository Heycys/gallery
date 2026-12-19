import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { sha256Of } from "../../src/core/snapshots.mjs";
import { GRANT_ACTIONS, GRANT_IDLE, GRANT_LIFE, checkGrant, createHostGrants, errorCode, redactLine } from "../../src/server/host-grants.mjs";
import { HOSTS_FILE, HOSTS_MOST, HOST_NAME_MOST, LOCAL_HOST, createHostRegistry, hostName, isHostId } from "../../src/server/host-registry.mjs";
import { HOSTS_ROUTE, HOST_ROUTES, HOST_ROUTES_V2, createHostRoutes, hostKey } from "../../src/server/host-routes.mjs";
import { createSnapshotStore } from "../../src/server/snapshot-store.mjs";
import { supportsAnswer } from "../../src/shared/host-capabilities.mjs";
import { QUOTE_PROVIDERS } from "../../src/shared/host-quote.mjs";
import { docKey } from "../../src/shared/view-sessions.mjs";
import { createHash } from "node:crypto";

// The hosts kept apart (docs/embed.md "Hosts, keys and requests"): src/server/host-registry.mjs (each
// host's key given once, its hash alone kept), src/server/host-grants.mjs (a grant's checks, its end by disuse, by time, by a
// withdrawal; what the log says), src/server/snapshot-store.mjs's claims (two hosts that handed in one bundle: what one
// withdraws, hands in again or lets go for its quota is its own) and v2's requests through a server of src/server/host-routes.mjs:
// no host reaches another's grant, panel, claim or key, a removed host's key, grants and panels answer nothing, and nothing the
// log or a refusal says holds a key, a panel's address or a word of a document. Every host and document here is made up.

const root = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "host-grants-")));
const folder = (name) => path.join(root, name);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");
const PNG_B = Buffer.concat([PNG, Buffer.from("another")]);
const WORDS = "只有这两个宿主才看得到的正文";
const bundle = ({ id = "doc-1", file = "docs/report.md", text = `# 报告\n\n${WORDS}。\n\n![图](a.png)\n`, resources = [["docs/a.png", PNG]] } = {}) => {
  const source = Buffer.from(text);
  return { artifact: { id, sha256: sha256Of(source) }, path: file, format: "markdown", source: new Uint8Array(source), resources: resources.map(([where, bytes]) => ({ path: where, sha256: sha256Of(bytes), bytes })) };
};
const overHttp = (value) => ({ ...value, source: Buffer.from(value.source).toString("base64"), resources: value.resources.map((each) => ({ ...each, bytes: Buffer.from(each.bytes).toString("base64") })) });

// ---------- the registry ----------
{
  const data = folder("registry");
  const registry = createHostRegistry({ data });
  assert.deepEqual(await registry.list(), [], "none before one is registered");
  assert.equal(fs.existsSync(path.join(data, HOSTS_FILE)), false, "and nothing written for asking");
  const [one, two] = await Promise.all([registry.add("编辑器"), registry.add(" Second host ")]);
  assert.ok(one.ok && two.ok, "two at once, both kept");
  assert.match(one.key, /^[0-9a-f]{64}$/);
  assert.notEqual(one.key, two.key);
  assert.equal(two.host.name, "Second host", "its name trimmed");
  for (const { host } of [one, two]) assert.ok(isHostId(host.id) && host.id === host.id.toLowerCase(), "an id in one case: it names a file");
  const file = path.join(data, HOSTS_FILE);
  const text = fs.readFileSync(file, "utf8");
  for (const { key } of [one, two]) {
    assert.ok(!text.includes(key), "the key is not kept");
    assert.ok(text.includes(sha256Of(key)), "its SHA-256 is");
  }
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600, "its owner's alone to read");
  assert.deepEqual((await registry.list()).map((host) => host.name).sort(), ["Second host", "编辑器"].sort());
  assert.ok(!JSON.stringify(await registry.list()).includes(sha256Of(one.key)), "a list says nothing of a key");
  assert.equal((await registry.hostOf(one.key)).id, one.host.id);
  assert.equal((await registry.hostOf(two.key)).id, two.host.id);
  for (const [what, key] of [["none", ""], ["a wrong one", "0".repeat(64)], ["its hash as one", sha256Of(one.key)], ["its case changed", one.key.toUpperCase()], ["cut short", one.key.slice(0, 63)], ["no string", undefined]]) assert.equal(await registry.hostOf(key), null, what);
  assert.equal((await registry.add("SECOND HOST")).reason, "conflict", "one host to a name, in any case");
  for (const bad of ["", "  ", "a\u0007b", "x".repeat(HOST_NAME_MOST + 1), LOCAL_HOST, "Local", 3, null]) assert.equal((await registry.add(bad)).reason, "shape", JSON.stringify(bad));
  assert.equal(hostName("x".repeat(HOST_NAME_MOST)), "x".repeat(HOST_NAME_MOST));
  assert.equal((await registry.remove(one.host.id)).host.name, "编辑器");
  assert.equal(await registry.hostOf(one.key), null, "a host removed: its key is nobody's");
  assert.equal((await registry.hostOf(two.key)).id, two.host.id, "the other's as it was");
  assert.equal((await registry.remove(one.host.id)).reason, "missing");
  assert.equal((await registry.remove(LOCAL_HOST)).reason, "missing", "the built-in host is not in it");
  const again = await registry.add("编辑器");
  assert.notEqual(again.host.id, one.host.id, "registered anew by the same name: another host");
  for (const bad of ["../x", "h-../../x", "h-ABCDEF0123456789ABCD", "con", "", null]) assert.equal(isHostId(bad), false, JSON.stringify(bad));
  // A file that is not the registry's lets nobody in, and is never written over.
  for (const broken of ["{", "[]", '{"version":2,"hosts":[]}', text.replace(/"key": "[0-9a-f]+"/, '"key": "x"')]) {
    fs.writeFileSync(file, broken);
    assert.equal(await registry.hostOf(two.key), null, "nobody let in");
    assert.equal((await registry.add("third")).reason, "registry");
    assert.equal((await registry.remove(two.host.id)).reason, "registry");
    assert.equal(fs.readFileSync(file, "utf8"), broken, "left as it was");
  }
  fs.writeFileSync(file, JSON.stringify({ version: 1, hosts: Array.from({ length: HOSTS_MOST }, (_, at) => ({ id: `h-${String(at).padStart(20, "0")}`, name: `host ${at}`, key: sha256Of(`key ${at}`), added: "2026-01-01T00:00:00.000Z" })) }));
  assert.equal((await registry.add("one more")).reason, "too-large");
}

// ---------- the store: one bundle, two hosts ----------
const A = `h-${"a".repeat(20)}`;
const B = `h-${"b".repeat(20)}`;
{
  const data = folder("claims");
  let clock = Date.parse("2026-01-01T00:00:00Z");
  const now = () => clock;
  let store = createSnapshotStore({ data, now });
  const first = await store.put(bundle(), { host: A });
  const second = await store.put(bundle(), { host: B });
  const { id } = first;
  assert.equal(second.id, id, "the same bundle, the same snapshot");
  assert.equal(first.added && second.added, true, "new to each: that another held it already is not said");
  assert.equal((await store.put(bundle(), { host: B })).added, false);
  assert.equal((await store.usage()).manifests, 1, "kept once");
  const pictureFor = async (host) => (await store.object(id, "docs/a.png", { host })).reason ?? "shown";
  const stateFor = (host) => store.state(id, { host });
  assert.deepEqual([await pictureFor(A), await pictureFor(B), await pictureFor(LOCAL_HOST)], ["shown", "shown", "missing"], "a host that never handed it in holds none of it");
  assert.deepEqual([await stateFor(A), await stateFor(B), await stateFor(LOCAL_HOST)], ["held", "held", "missing"]);
  assert.equal(await store.manifest(id), null);
  assert.equal((await store.source(id)).reason, "missing");
  const manifestFile = path.join(data, "snapshots", "manifests", `${id}.json`);
  const kept = fs.readFileSync(manifestFile, "utf8");
  const claimFile = (host) => path.join(data, "snapshots", "claims", `${host}.json`);
  const claimOf = (host) => JSON.parse(fs.readFileSync(claimFile(host), "utf8"));

  // By its path: one host's alone, whatever the other does after.
  clock += 5000;
  const used = claimOf(A).snapshots[id].used;
  const byPath = await store.revoke({ id, path: "docs/a.png" }, { host: A });
  assert.deepEqual(byPath, { ok: true, snapshots: [], paths: [{ id, path: "docs/a.png" }], objects: [sha256Of(PNG)] }, "what the host holds no more: that another still does is not said");
  assert.equal(claimOf(A).snapshots[id].used, used, "a withdrawal is no use: its time of use as it was");
  assert.deepEqual([await pictureFor(A), await pictureFor(B)], ["revoked", "shown"]);
  assert.equal(fs.readFileSync(manifestFile, "utf8"), kept, "the manifest says nothing of it");
  assert.equal((await store.manifest(id, { host: A })).revoked.length, 1);
  assert.equal((await store.manifest(id, { host: B })).revoked.length, 0);
  await store.put(bundle(), { host: B });
  assert.deepEqual([await pictureFor(A), await pictureFor(B)], ["revoked", "shown"], "handed in again by the other: what this one withdrew stays withdrawn");
  await store.put(bundle(), { host: A });
  assert.deepEqual([await pictureFor(A), await pictureFor(B)], ["shown", "shown"], "handed in again by itself: granted again");

  // By its content.
  assert.deepEqual((await store.revoke({ object: sha256Of(PNG) }, { host: B })).paths, [{ id, path: "docs/a.png" }]);
  assert.deepEqual([await pictureFor(A), await pictureFor(B)], ["shown", "revoked"]);
  assert.equal(fs.existsSync(path.join(data, "snapshots", "objects", sha256Of(PNG))), true, "the object stays: the other holds it");
  const source = bundle().artifact.sha256;
  assert.deepEqual((await store.revoke({ object: source }, { host: B })).snapshots, [id], "its document's own content: the snapshot whole");
  assert.deepEqual([await stateFor(A), await stateFor(B), await pictureFor(A)], ["held", "missing", "shown"]);

  // Whole, and by one that does not hold it.
  for (const withdrawal of [{ id }, { id, path: "docs/a.png" }, { object: source }, { object: sha256Of(PNG) }]) {
    assert.deepEqual(await store.revoke(withdrawal, { host: B }), { ok: false, reason: "missing" }, `nothing of another's to withdraw: ${JSON.stringify(withdrawal).slice(0, 30)}`);
    assert.deepEqual(await store.revoke(withdrawal), { ok: false, reason: "missing" }, "nor for the built-in host");
  }
  assert.equal(await pictureFor(A), "shown");
  await store.put(bundle(), { host: B });
  assert.deepEqual((await store.revoke({ id }, { host: A })).snapshots, [id]);
  assert.deepEqual([await stateFor(A), await stateFor(B), await pictureFor(B)], ["missing", "held", "shown"]);
  assert.equal(fs.existsSync(manifestFile), true);

  // Another server on the same folder: each claim as it was left.
  await store.put(bundle(), { host: A });
  await store.revoke({ id, path: "docs/a.png" }, { host: A });
  await store.settled();
  store = createSnapshotStore({ data, now });
  assert.deepEqual([await pictureFor(A), await pictureFor(B)], ["revoked", "shown"], "read back: what was withdrawn stays so");
  // A claim's file that is none (cut short, another host's put in its place) holds nothing; the other's as it was.
  const claimA = fs.readFileSync(claimFile(A), "utf8");
  for (const broken of [claimA.slice(0, 40), fs.readFileSync(claimFile(B), "utf8"), "[]", "null"]) {
    fs.writeFileSync(claimFile(A), broken);
    store = createSnapshotStore({ data, now });
    assert.deepEqual([await stateFor(A), await stateFor(B)], ["missing", "held"], "what a claim does not say is not held");
  }
  fs.writeFileSync(claimFile(A), claimA);
  store = createSnapshotStore({ data, now });

  // A withdrawal that could not be written is an error, never said done; nothing of the disk is deleted for it.
  fs.rmSync(claimFile(B));
  fs.mkdirSync(path.join(claimFile(B), "in-the-way"), { recursive: true });
  const stuck = createSnapshotStore({ data: folder("stuck"), now });
  await stuck.put(bundle(), { host: B });
  const stuckClaims = path.join(folder("stuck"), "snapshots", "claims");
  fs.rmSync(path.join(stuckClaims, `${B}.json`));
  fs.mkdirSync(path.join(stuckClaims, `${B}.json`, "in-the-way"), { recursive: true });
  await assert.rejects(stuck.revoke({ id }, { host: B }));
  assert.equal(await stuck.state(id, { host: B }), "held", "still held, as its host was told");
  fs.rmSync(path.join(stuckClaims, `${B}.json`), { recursive: true });
  assert.deepEqual((await stuck.revoke({ id }, { host: B })).snapshots, [id], "asked again, once it can be");
  assert.equal((await stuck.usage()).objects, 0);
  // A claim that is there and cannot be read: an error, and nothing of it deleted as held by nobody.
  await assert.rejects(store.put(bundle({ id: "doc-2" }), { host: A }), "no change is made over a claim not read");
  assert.equal(fs.existsSync(manifestFile), true);
  fs.rmSync(claimFile(B), { recursive: true });
  await store.put(bundle(), { host: B });

  // Removed: its claim goes, with what it alone held, and nothing comes after.
  await store.put(bundle({ id: "doc-3", file: "only-a.md", text: "# 甲的\n", resources: [["c.png", PNG_B]] }), { host: A });
  assert.equal(await store.forget(A), 2);
  assert.equal(fs.existsSync(claimFile(A)), false);
  assert.deepEqual(await store.claimed(A), []);
  assert.equal(fs.existsSync(path.join(data, "snapshots", "objects", sha256Of(PNG_B))), false, "what it alone held is deleted");
  assert.deepEqual([await stateFor(A), await stateFor(B), await pictureFor(B)], ["missing", "held", "shown"]);
  assert.equal((await store.put(bundle(), { host: A })).ok, false, "a bundle still coming in for it is not kept");
  assert.equal(fs.existsSync(claimFile(A)), false);
  assert.throws(() => store.forget(LOCAL_HOST));
  assert.throws(() => store.put(bundle(), { host: "../x" }), /a host's/);
  await assert.rejects(store.source(id, { host: "nobody" }));
}

// A removal stopped halfway (the registry without the host, its claim still there) ends at the next run's first put: what it alone
// held goes, the others' stay. Where the registry cannot tell, nobody's claim goes.
{
  const data = folder("orphans");
  const registry = createHostRegistry({ data });
  const [a, b] = [(await registry.add("甲")).host.id, (await registry.add("乙")).host.id];
  const before = createSnapshotStore({ data, registered: registry.ids });
  const { id } = await before.put(bundle(), { host: a });
  await before.put(bundle({ id: "alone", file: "alone.md", text: "# 甲的\n", resources: [["c.png", PNG_B]] }), { host: a });
  for (const host of [b, LOCAL_HOST]) await before.put(bundle(), { host });
  await before.settled();
  await registry.remove(a);
  const claimFile = (host) => path.join(data, "snapshots", "claims", `${host}.json`);
  const registryFile = path.join(data, HOSTS_FILE);
  const registered = fs.readFileSync(registryFile, "utf8");
  fs.writeFileSync(registryFile, "{");
  assert.equal(await registry.ids(), null, "a file that is not the registry's: not known, never none");
  await createSnapshotStore({ data, registered: registry.ids }).put(bundle(), { host: LOCAL_HOST });
  await createSnapshotStore({ data, registered: () => Promise.reject(new Error("the disk's refusal")) }).put(bundle(), { host: LOCAL_HOST });
  assert.deepEqual([a, b, LOCAL_HOST].map((host) => fs.existsSync(claimFile(host))), [true, true, true], "not knowing who is registered, nothing is dropped");
  fs.writeFileSync(registryFile, registered);
  assert.deepEqual(await registry.ids(), new Set([b]));
  const after = createSnapshotStore({ data, registered: registry.ids });
  assert.equal(await after.state(id, { host: b }), "held");
  await after.put(bundle(), { host: b });
  assert.deepEqual([a, b, LOCAL_HOST].map((host) => fs.existsSync(claimFile(host))), [false, true, true], "the claim of a host registered no more goes");
  assert.equal(await after.state(id, { host: LOCAL_HOST }), "held", "the built-in host is in no registry: its claim stays");
  assert.equal(fs.existsSync(path.join(data, "snapshots", "objects", sha256Of(PNG_B))), false, "with what it alone held");
  assert.deepEqual([await after.state(id, { host: a }), await after.state(id, { host: b }), (await after.object(id, "docs/a.png", { host: b })).ok], ["missing", "held", true]);
}

// The quota is each host's own: one that fills its own lets go of its own, the other's untouched.
{
  let clock = 0;
  const data = folder("quota");
  const store = createSnapshotStore({ data, quota: 2600, now: () => clock });
  const sized = (name, fill) => bundle({ id: name, file: `${name}.md`, text: `# ${name}`, resources: [[`${name}.png`, new Uint8Array(1000).fill(fill)]] });
  const older = await store.put(sized("b-1", 1), { host: B });
  const shared = await store.put(sized("a-1", 2), { host: B });
  clock = 100_000;
  assert.equal((await store.put(sized("a-1", 2), { host: A })).id, shared.id);
  for (let at = 2; at < 6; at++) {
    clock += 100_000;
    await store.put(sized(`a-${at}`, at + 1), { host: A });
  }
  assert.equal(await store.state(shared.id, { host: A }), "evicted", "let go for the quota: said so to its host");
  assert.equal((await store.source(shared.id, { host: A })).reason, "evicted");
  assert.equal((await store.object(shared.id, "a-1.png", { host: A })).reason, "evicted");
  assert.equal((await store.claimed(A)).length, 2);
  assert.deepEqual([await store.state(older.id, { host: B }), await store.state(shared.id, { host: B })], ["held", "held"], "the other host's, used longer ago, are kept");
  assert.equal((await store.object(shared.id, "a-1.png", { host: B })).ok, true);
  assert.equal(await store.state(shared.id, { host: LOCAL_HOST }), "missing", "a host that never held it is told nothing of it");
  await store.settled();
  const later = createSnapshotStore({ data, quota: 2600, now: () => clock });
  assert.equal(await later.state(shared.id, { host: A }), "evicted", "after a restart too");
  assert.equal((await later.put(sized("a-1", 2), { host: A })).added, true);
  assert.equal(await later.state(shared.id, { host: A }), "held", "handed in again: held again");
  // A use moves its own host's time alone: the one read stays, the other's order as it was.
  clock += 100_000;
  assert.ok(await later.manifest(older.id, { host: B }));
  clock += 100_000;
  await later.put(sized("b-2", 9), { host: B });
  assert.deepEqual([await later.state(older.id, { host: B }), await later.state(shared.id, { host: B }), await later.state(shared.id, { host: A })], ["held", "evicted", "held"]);
}

// ---------- the grants ----------
const SNAP = "1".repeat(64);
const WANT = { workspace: "工作区 1", doc: { provider: "snapshot", id: SNAP }, actions: ["quote", "view"], origin: "http://127.0.0.1:5173" };
{
  const asked = checkGrant(WANT);
  assert.deepEqual(asked.wanted.actions, ["view", "quote"], "the actions in their own order, each once");
  assert.equal(asked.wanted.life, GRANT_LIFE);
  for (const [what, change, reason = "shape"] of [
    ["no workspace", { workspace: "" }], ["a workspace too long", { workspace: "x".repeat(129) }], ["a control character in it", { workspace: "a\nb" }], ["a workspace of no string", { workspace: 3 }],
    ["no document", { doc: null }], ["a source of none", { doc: { provider: "disk", id: SNAP } }], ["a document with no id", { doc: { provider: "snapshot" } }], ["a document's id past 256 characters (the second protocol's doc.id)", { doc: { provider: "buffer", id: "b".repeat(257) } }], ["a DEL in it", { doc: { provider: "buffer", id: "b\u007f1" } }],
    ["no action", { actions: [] }], ["an action of none", { actions: ["view", "delete"] }], ["actions no list", { actions: "view" }],
    ["a wildcard origin", { origin: "*" }, "origin"], ["no origin", { origin: undefined }, "origin"], ["an origin with a directive", { origin: "http://a.test; script-src *" }, "origin"],
    ["a life past the most", { life: GRANT_LIFE + 1 }], ["a life of none", { life: 0 }], ["a life of no number", { life: "1" }],
  ]) assert.equal(checkGrant({ ...WANT, ...change }).reason, reason, what);
  assert.equal(checkGrant({ ...WANT, doc: { provider: "buffer", id: "b".repeat(256) } }).ok, true, "a document's id of 256 characters: taken");

  let clock = 1_000_000;
  const grants = createHostGrants({ now: () => clock, most: 3 });
  const of = (host, change = {}) => grants.issue(host, checkGrant({ ...WANT, ...change }).wanted);
  const mine = of(A);
  const theirs = of(B);
  assert.match(mine.id, /^[A-Za-z0-9_-]{24}$/);
  assert.equal(new Date(mine.expires).getTime(), clock + GRANT_LIFE);
  assert.equal(mine.idle, GRANT_IDLE);
  // Another host's grant is none, whatever is asked of it.
  assert.equal(grants.get(B, mine.id), null);
  assert.equal(grants.use(B, mine.id), false);
  assert.deepEqual(grants.revoke(B, { grant: mine.id }), []);
  assert.equal(grants.get(A, mine.id).id, mine.id);
  // Withdrawn by its workspace, its document, both, all: its own host's alone, and nothing for nothing said.
  const elsewhere = of(A, { workspace: "工作区 2" });
  assert.deepEqual(grants.revoke(A, {}), [], "nothing said: nothing withdrawn");
  assert.deepEqual(grants.revoke(A), []);
  assert.deepEqual(grants.revoke(A, { workspace: "工作区 2", doc: { provider: "snapshot", id: "2".repeat(64) } }), [], "both said: of both");
  assert.deepEqual(grants.revoke(A, { workspace: WANT.workspace }), [mine.id], "the same word for a workspace in two hosts is two workspaces");
  assert.deepEqual([grants.get(A, elsewhere.id)?.id, grants.get(B, theirs.id)?.id], [elsewhere.id, theirs.id]);
  assert.deepEqual(grants.revoke(A, { doc: { provider: "buffer", id: SNAP } }), [], "another source's document of the same id is another");
  assert.deepEqual(grants.revoke(A, { doc: WANT.doc }), [elsewhere.id]);
  of(A);
  assert.equal(grants.revoke(A, { all: true }).length, 1);
  assert.equal(grants.get(B, theirs.id)?.id, theirs.id, "the other host's as it was");
  // Left unused past its time, and at the end of its life however used.
  const idle = of(A);
  clock += GRANT_IDLE;
  assert.equal(grants.use(A, idle.id), true, "used within its time");
  clock += GRANT_IDLE;
  assert.equal(grants.use(A, idle.id), true, "a use gives it its time again");
  assert.equal(grants.get(B, theirs.id), null, "one left unused is gone");
  clock += GRANT_IDLE + 1;
  assert.equal(grants.use(A, idle.id), false);
  const brief = of(A, { life: 1000 });
  clock += 999;
  assert.equal(grants.use(A, brief.id), true);
  clock += 1;
  assert.equal(grants.get(A, brief.id), null, "its life over");
  const long = of(A);
  for (let at = clock; clock < at + GRANT_LIFE - GRANT_IDLE; clock += GRANT_IDLE) assert.equal(grants.use(A, long.id), true);
  clock += GRANT_IDLE;
  assert.equal(grants.use(A, long.id), false, "seven days at most, however used");
  // Past the most of one host's, its own used longest ago goes.
  const keep = of(B);
  const many = [];
  for (let at = 0; at < 4; at++) {
    clock += 10;
    many.push(of(A));
  }
  assert.deepEqual(many.map((each) => Boolean(grants.get(A, each.id))), [false, true, true, true]);
  assert.ok(grants.get(B, keep.id), "never another host's");
  assert.equal(grants.list().length, 4);
  assert.deepEqual(grants.list(B).map((each) => each.id), [keep.id]);
  assert.equal(grants.forget(A).length, 3);
  assert.equal(of(A), null, "a host removed is given none after");
  assert.ok(grants.get(B, keep.id));
  assert.throws(() => grants.issue("nobody", checkGrant(WANT).wanted));
  assert.deepEqual(GRANT_ACTIONS, ["view", "quote", "edit", "export", "commit"]);
}

// ---------- what the log says ----------
{
  const cap = "AbCdEfGhIjKlMnOpQrStUvWx";
  const key = "ab".repeat(32);
  assert.equal(redactLine(`GET /e/${cap}/r/docs/a.png failed`), "GET /e/…/r/docs/a.png failed");
  assert.equal(redactLine(`Authorization: Bearer ${key}`), "Authorization: Bearer …");
  for (const secret of [cap, key, `${cap}${cap}`]) {
    for (const line of [`x ${secret} y`, `"${secret}"`, `(${secret})`, `k=${secret}&`, `\n${secret}\n`, `/e/${secret}`]) assert.ok(!redactLine(line).includes(secret), line);
  }
  assert.equal(redactLine("a short line, as it is (host-routes.mjs:12)"), "a short line, as it is (host-routes.mjs:12)");
  assert.equal(redactLine("a\nb\tc"), "a b c", "on one line");
  assert.ok(redactLine("word ".repeat(1000)).length <= 400);
  // An error by its code and its place, never its words (JSON's quotes what it read).
  let read = null;
  try {
    JSON.parse(`{"source": ${WORDS}`);
  } catch (error) {
    read = error;
  }
  assert.ok(read.message.includes("source") || read.message.includes(WORDS.slice(0, 2)), "the error's own words hold what was read");
  assert.match(errorCode(read), /^SyntaxError \(host-grants\.mjs:\d+\)$/);
  assert.match(errorCode(Object.assign(new Error(`open ${WORDS}`), { code: "EACCES" })), /^EACCES \(host-grants\.mjs:\d+\)$/);
  assert.match(errorCode(new Error(`words\n    at ${key}.mjs:1:1\n    at secret (/e/${cap}/x.js:2:2)`)), /^Error \(host-grants\.mjs:\d+\)$/, "a message that looks like a place is none");
  for (const odd of [null, undefined, "text", { code: WORDS, name: WORDS }, { name: "x y" }]) assert.equal(errorCode(odd), "error", JSON.stringify(odd) ?? "undefined");
}

// ---------- v2's requests, through a server ----------
{
  const data = folder("server");
  const kit = folder("kit");
  const vendor = folder("vendor");
  fs.mkdirSync(vendor, { recursive: true });
  fs.mkdirSync(kit, { recursive: true });
  let clock = Date.parse("2026-02-01T00:00:00Z");
  const now = () => clock;
  const log = [];
  const say = (line) => log.push(String(line));
  let fault = null; // what the store the embed source reads throws, when a check asks for it
  const options = { now, files: { kit, vendor } };
  // (What a removal stopped halfway would have left: the claim of a host the registry does not have.)
  const orphan = path.join(data, "snapshots", "claims", `h-${"0".repeat(20)}.json`);
  fs.mkdirSync(path.dirname(orphan), { recursive: true });
  fs.writeFileSync(orphan, JSON.stringify({ v: 1, host: `h-${"0".repeat(20)}`, snapshots: { ["f".repeat(64)]: { used: "2026-01-01T00:00:00.000Z", revoked: [] } }, evicted: {} }));
  const routes = createHostRoutes({ data, logger: { warn: say, log: say, info: say, error: say }, embedOptions: options, grantOptions: { now }, storeOptions: { now, quota: 60_000 } });
  options.store = { ...routes.store, source: (...asked) => (fault ? Promise.reject(fault) : routes.store.source(...asked)) };
  const server = http.createServer((request, response) => void routes.handle(request, response, new URL(request.url, "http://localhost")));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const answers = []; // every answer's text: none may hold a key but the one that gives it
  const ask = (where, { key = null, body = {}, raw = null, method = "POST", headers = {} } = {}) => new Promise((resolve, reject) => {
    const text = raw ?? JSON.stringify(body);
    const request = http.request({ host: "127.0.0.1", port, path: where, method, headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const said = Buffer.concat(chunks).toString("utf8");
        answers.push({ where, said });
        resolve({ status: response.statusCode, json: JSON.parse(said) });
      });
    });
    request.on("error", reject);
    request.end(text);
  });
  const v2 = (name, key, body) => ask(`/__gallery/host/v2/${name}`, { key, body });
  const v1 = (name, key, body) => ask(`/__gallery/host/${name}`, { key, body });
  const open = (address, headers = {}) => new Promise((resolve, reject) => {
    const where = new URL(address);
    http.get({ host: where.hostname, port: where.port, path: where.pathname, headers: { Host: where.host, ...headers } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, text: Buffer.concat(chunks).toString("utf8") }));
    }).on("error", reject);
  });
  const problemOf = (page) => JSON.parse(/<script type="application\/json" id="gallery-embed">([\s\S]*?)<\/script>/.exec(page.text)[1]).problem ?? null;
  const management = await hostKey(data);
  const hosts = (action, body = {}) => v2("hosts", management, { action, ...body });

  // The keys: each opens its own requests and nothing else.
  const a = await hosts("add", { name: "甲" });
  const b = await hosts("add", { name: "乙" });
  assert.deepEqual([a.status, b.status], [201, 201]);
  const [keyA, keyB] = [a.json.key, b.json.key];
  const [idA, idB] = [a.json.host.id, b.json.host.id];
  assert.equal((await hosts("add", { name: "甲" })).status, 409);
  assert.equal((await hosts("add", { name: "" })).status, 400);
  for (const action of [undefined, "other", "constructor", "__proto__", 3]) assert.equal((await hosts(action)).status, 400, String(action));
  for (const route of [...HOST_ROUTES, HOSTS_ROUTE]) {
    for (const key of [keyA, null, "0".repeat(64)]) {
      const answer = await ask(route, { key, body: { action: "list" } });
      assert.deepEqual([answer.status, answer.json.reason], [401, "key"], `${route}: a host's key, none, a wrong one`);
    }
  }
  for (const route of HOST_ROUTES_V2) {
    const managed = await ask(route, { key: management });
    assert.deepEqual([managed.status, managed.json.reason], [403, "management"], `${route}: the management key is no host's`);
    for (const key of [null, "0".repeat(64), sha256Of(keyA)]) assert.equal((await ask(route, { key })).status, 401, `${route}: no key, a wrong one, a key's hash`);
  }
  for (const [route, key] of [...HOST_ROUTES_V2.map((route) => [route, keyA]), [HOSTS_ROUTE, management]]) {
    for (const [what, how, status, reason] of [
      ["an Origin", { headers: { Origin: "http://127.0.0.1:5173" } }, 403, "origin"], ["an opaque Origin", { headers: { Origin: "null" } }, 403, "origin"], ["Gallery's own Origin", { headers: { Origin: `http://127.0.0.1:${port}` } }, 403, "origin"],
      ["a browser's same-origin", { headers: { "Sec-Fetch-Site": "same-origin" } }, 403, "site"], ["a browser's cross-site", { headers: { "Sec-Fetch-Site": "cross-site" } }, 403, "site"],
      ["a type not JSON", { headers: { "Content-Type": "text/plain" } }, 415, "type"], ["a body not JSON", { raw: "{" }, 400, "json"], ["a body no object", { raw: "[1]" }, 400, "shape"],
      ["GET", { method: "GET" }, 405, "method"], ["DELETE", { method: "DELETE" }, 405, "method"],
    ]) {
      const answer = await ask(route, { key, ...how });
      assert.deepEqual([answer.status, answer.json.reason], [status, reason], `${route}: ${what}`);
    }
  }
  assert.equal((await v2("grant", keyA, { workspace: "x".repeat(70_000) })).status, 413, "a body too large");
  for (const where of ["/__gallery/host/v2/", "/__gallery/host/v2/other", "/__gallery/host/v2/hosts/", "/__gallery/host/v2/../v2/constructor"]) assert.equal((await ask(where, { key: keyA })).status, 404, where);

  // The same bundle from both, and from the built-in host: a panel of each.
  const sent = overHttp(bundle());
  const HOST = "http://127.0.0.1:5173";
  const snapshots = [];
  for (const answer of [await v2("snapshot", keyA, sent), await v2("snapshot", keyB, sent), await v1("snapshot", management, sent)]) {
    assert.deepEqual([answer.status, answer.json.added], [201, true], "new to each");
    snapshots.push(answer.json.snapshot);
  }
  assert.equal(fs.existsSync(orphan), false, "the claim of a host registered no more went at the first bundle");
  const [snapshot] = snapshots;
  assert.ok(snapshots.every((each) => each === snapshot));
  const doc = { provider: "snapshot", id: snapshot };
  const want = { workspace: "w", doc, actions: ["view", "quote"], origin: HOST };
  const grantA = (await v2("grant", keyA, want)).json.grant;
  const grantB = (await v2("grant", keyB, want)).json.grant;
  assert.deepEqual([grantA.host, grantB.host, grantA.workspace], [idA, idB, "w"]);
  for (const [what, change, status, reason] of [["a document of none", { doc: { provider: "snapshot", id: "e".repeat(64) } }, 404, "missing"], ["an id that is no snapshot's", { doc: { provider: "snapshot", id: "x" } }, 404, "missing"], ["a source with no panels yet", { doc: { provider: "file", id: "x" } }, 415, "unsupported"], ["an origin with a path", { origin: `${HOST}/x` }, 400, "origin"], ["no action", { actions: [] }, 400, "shape"]]) {
    const answer = await v2("grant", keyA, { ...want, ...change });
    assert.deepEqual([answer.status, answer.json.reason], [status, reason], what);
  }
  const only = (await v2("snapshot", keyA, overHttp(bundle({ id: "only-a", file: "only.md", text: "# 甲\n", resources: [] })))).json.snapshot;
  assert.equal((await v2("grant", keyB, { ...want, doc: { provider: "snapshot", id: only } })).status, 404, "a snapshot another host holds is none of this one's");
  const panelA = await v2("panel", keyA, { grant: grantA.id, place: { view: "rendered", line: 3 } });
  const panelA2 = await v2("panel", keyA, { grant: grantA.id, view: "source", lang: "en" });
  const panelB = await v2("panel", keyB, { grant: grantB.id });
  const panelL = await v1("panel", management, { snapshot, origin: HOST });
  for (const made of [panelA, panelA2, panelB, panelL]) {
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const page = await open(made.json.address);
    assert.equal(page.status, 200);
    assert.ok(page.text.includes(WORDS), "its document shown");
    assert.match(page.headers["content-security-policy"], /frame-ancestors http:\/\/127\.0\.0\.1:5173;/, "framed by its grant's origin alone");
    for (const secret of [management, keyA, keyB, grantA.id, grantB.id, idA, idB]) assert.ok(!page.text.includes(secret), "no key, grant or host's id on a page");
  }
  // A grant's panel is made with its actions and its workspace (host-routes grantedPanel): its page offers what the grant gives (quote
  // too, not view alone), its session the key of the grant's workspace's document.
  const configOf = (page) => JSON.parse(/<script type="application\/json" id="gallery-embed">([\s\S]*?)<\/script>/.exec(page.text)[1]);
  const grantedPage = configOf(await open(panelA.json.address));
  assert.deepEqual(grantedPage.features, ["quote", "actions", "links"], "the grant's quote reaches its panel's page");
  assert.equal(grantedPage.wire.session, createHash("sha256").update(docKey({ host: idA, workspace: "w", provider: "snapshot", id: snapshot })).digest("base64url").slice(0, 43), "its session the grant's workspace's document");
  assert.equal(grantedPage.wire.abilities.actions.quote, true);
  assert.deepEqual(configOf(await open(panelL.json.address)).features, ["quote", "actions", "links"], "v1's panel: views and quotes, as before");
  assert.equal((await v2("panel", keyA, { grant: grantA.id, view: "edit" })).status, 400);
  assert.equal((await v2("panel", keyA, { grant: "nope" })).status, 400);
  const unseen = (await v2("grant", keyA, { ...want, workspace: "w2", actions: ["export"] })).json.grant;
  assert.deepEqual([(await v2("panel", keyA, { grant: unseen.id })).status, (await v2("panel", keyA, { grant: unseen.id })).json.reason], [403, "grant"], "no panel of a grant that does not let it be viewed");
  assert.equal((await v2("revoke", keyA, { grant: unseen.id })).status, 200);

  // What is another host's answers as what is not there.
  const nothing = { ok: false, reason: "missing" };
  assert.deepEqual((await v2("panel", keyB, { grant: grantA.id })).json, nothing, "a panel of another's grant");
  assert.deepEqual((await v2("revoke", keyB, { grant: grantA.id })).json, nothing, "another's grant withdrawn");
  assert.deepEqual((await v2("dispose", keyB, { panel: panelA.json.panel })).json, nothing, "another's panel disposed");
  assert.deepEqual((await v2("dispose", keyB, { panel: panelL.json.panel })).json, nothing, "the built-in host's panel");
  assert.deepEqual((await v1("dispose", management, { panel: panelA.json.panel })).json, nothing, "a host's panel, by v1's");
  assert.deepEqual((await v2("revoke", keyB, { snapshot: only })).json, nothing, "another's snapshot");
  assert.deepEqual((await v2("revoke", keyB, { doc: { provider: "snapshot", id: only } })).json, { ok: true, grants: [], closed: [] });
  for (const made of [panelA, panelA2, panelB, panelL]) assert.equal((await open(made.json.address)).status, 200, "each as it was");
  // An unclear withdrawal is none.
  for (const unclear of [{}, { all: false }, { all: 1 }, { grant: null }, { workspace: "" }, { doc: {} }, { grant: grantA.id, all: true }, { grant: grantA.id, workspace: "w" }, { all: true, snapshot }, { path: "docs/a.png" }, { workspace: "w", object: sha256Of(PNG) }]) assert.equal((await v2("revoke", keyA, unclear)).status, 400, JSON.stringify(unclear).slice(0, 60));
  assert.equal((await open(panelA.json.address)).status, 200);

  // A file withdrawn by one: its own panels alone to load again, the others' picture served.
  const picture = (made) => open(`${made.json.address}r/docs/a.png`, { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "image" }).then(({ status }) => status);
  const file = await v2("revoke", keyA, { snapshot, path: "docs/a.png" });
  assert.deepEqual(file.json.panels.sort(), [panelA.json.panel, panelA2.json.panel].sort());
  assert.deepEqual([await picture(panelA), await picture(panelA2), await picture(panelB), await picture(panelL)], [404, 404, 200, 200]);
  assert.equal((await v2("snapshot", keyB, sent)).json.added, false);
  assert.equal(await picture(panelA), 404, "handed in again by the other: still withdrawn here");
  // The snapshot withdrawn whole, by its content: again its own alone.
  const whole = await v2("revoke", keyB, { object: bundle().artifact.sha256 });
  assert.deepEqual([whole.json.snapshots, whole.json.panels], [[snapshot], [panelB.json.panel]]);
  assert.equal(problemOf(await open(panelB.json.address)), "revoked");
  assert.deepEqual([problemOf(await open(panelA.json.address)), problemOf(await open(panelL.json.address))], [null, null]);
  assert.equal((await v2("panel", keyB, { grant: grantB.id })).status, 404, "nothing to show of a snapshot withdrawn");
  // By v1 (the built-in host): its own alone too.
  assert.deepEqual((await v1("revoke", management, { snapshot })).json.panels, [panelL.json.panel]);
  assert.deepEqual([problemOf(await open(panelL.json.address)), problemOf(await open(panelA.json.address))], ["revoked", null]);
  assert.ok((await open(panelA.json.address)).text.includes(WORDS));

  // A panel disposed leaves its grant; a grant withdrawn closes its panels, and no other's.
  assert.equal((await v2("dispose", keyA, { panel: panelA2.json.panel })).status, 200);
  assert.equal((await open(panelA2.json.address)).status, 404);
  assert.equal((await v2("snapshot", keyB, sent)).status, 201);
  const panelB2 = await v2("panel", keyB, { grant: grantB.id });
  const gone = await v2("revoke", keyA, { workspace: "w" });
  assert.deepEqual([gone.json.grants, gone.json.closed], [[grantA.id], [panelA.json.panel]]);
  for (const address of [panelA.json.address, panelA.json.addresses.source, `${panelA.json.address}r/docs/a.png`]) assert.equal((await open(address)).status, 404, "nothing of a grant withdrawn");
  assert.equal((await v2("panel", keyA, { grant: grantA.id })).status, 404);
  assert.ok((await open(panelB2.json.address)).text.includes(WORDS), "the other host's workspace of the same name is another");

  // A grant at its end by the clock: its panels answer nothing, nobody having closed them.
  const brief = (await v2("grant", keyB, { ...want, workspace: "brief", life: 60_000 })).json.grant;
  const shortly = await v2("panel", keyB, { grant: brief.id });
  clock += 59_000;
  assert.equal((await open(shortly.json.address)).status, 200);
  clock += 1_000;
  assert.equal((await open(shortly.json.address)).status, 404, "its life over");
  assert.equal((await v2("panel", keyB, { grant: brief.id })).status, 404);
  clock += GRANT_IDLE - 61_000;
  assert.equal((await open(panelB2.json.address)).status, 200, "used: its time again");
  clock += GRANT_IDLE + 1;
  assert.equal((await open(panelB2.json.address)).status, 404, "left unused");
  assert.equal((await v2("panel", keyB, { grant: grantB.id })).status, 404);

  // One host's panels past the most push out its own.
  const gB = (await v2("grant", keyB, want)).json.grant;
  const stays = await v2("panel", keyB, { grant: gB.id });
  await v2("snapshot", keyA, sent);
  const gA = (await v2("grant", keyA, want)).json.grant;
  const opened = [];
  for (let at = 0; at < 65; at++) {
    clock += 1;
    opened.push(await v2("panel", keyA, { grant: gA.id }));
  }
  assert.equal((await open(opened[0].json.address)).status, 404);
  assert.equal((await open(opened[64].json.address)).status, 200);
  assert.equal((await open(stays.json.address)).status, 200, "never another host's");

  // Let go for the quota: said so, and only to the host that held it.
  const bulky = (name) => overHttp(bundle({ id: name, file: `${name}.md`, text: `# ${name}\n`, resources: [[`${name}.png`, new Uint8Array(30_000).fill(name.length)]] }));
  clock += 1000;
  await v2("snapshot", keyA, bulky("one"));
  clock += 1000;
  await v2("snapshot", keyA, bulky("second"));
  const evicted = await v2("grant", keyA, want);
  assert.deepEqual([evicted.status, evicted.json.reason], [410, "evicted"]);
  assert.deepEqual([(await v2("panel", keyA, { grant: gA.id })).status, (await v2("panel", keyA, { grant: gA.id })).json.reason], [410, "evicted"]);
  assert.equal(problemOf(await open(opened[64].json.address)), "missing", "v1's page has no word for it: not there");
  assert.equal((await v2("panel", keyB, { grant: gB.id })).status, 201, "the other host holds it still");
  assert.equal((await v2("snapshot", keyA, sent)).status, 201);

  // Not built yet, said plainly.
  assert.deepEqual([(await v2("receipt", keyA, { grant: gA.id, requestId: "r1" })).status, (await v2("receipt", keyA, { grant: gA.id })).status], [404, 400]);

  // What a panel can do with a file (src/shared/host-capabilities.mjs's table), as the host's own grant lets it.
  const HAN = /[一-鿿]/;
  const md = { name: "docs/report.md", size: 2048 };
  const supported = await v2("supports", keyA, md);
  assert.equal(supported.status, 200);
  assert.deepEqual(supported.json, supportsAnswer({ ...md, lang: "zh" }), "the table's answer, in the language files are written in (the tests': zh)");
  assert.deepEqual(Object.keys(supported.json.answers), [...QUOTE_PROVIDERS], "each provider's");
  const { snapshot: ofSnapshot, buffer: ofBuffer, file: ofFile } = supported.json.answers;
  assert.deepEqual([supported.json.kind, supported.json.format, ofSnapshot.actions.view, ofSnapshot.actions.quote, ofSnapshot.actions.edit.no, ofBuffer.actions.view, ofBuffer.actions.edit, ofFile.actions.view, ofFile.actions.edit], ["format", "markdown", true, true, "read-only-source", true, true, true, true], "a buffer of Markdown shown and edited (its source on the embed's text surface); a file's too (H14)");
  assert.ok(HAN.test(ofSnapshot.actions.edit.words), ofSnapshot.actions.edit.words);
  const english = await v2("supports", keyA, { ...md, lang: "en" });
  assert.deepEqual(english.json, supportsAnswer({ ...md, lang: "en" }));
  assert.ok(!HAN.test(JSON.stringify(english.json)), "in the language asked");
  process.env.GALLERY_LANGUAGE = "en";
  try {
    assert.deepEqual((await v2("supports", keyA, md)).json, english.json, "none asked: the file language, as it is now");
  } finally {
    process.env.GALLERY_LANGUAGE = "zh";
  }
  assert.deepEqual((await v2("supports", keyA, { name: "photo.png", size: 4096, provider: "buffer" })).json.answers.buffer.actions.view.no, "format", "a provider asked: its answer alone");
  // A grant's actions and its document: what it does not give is "grant", the first layer that refuses saying why.
  const viewOnly = (await v2("grant", keyA, { ...want, workspace: "asking", actions: ["view"] })).json.grant;
  const byGrant = await v2("supports", keyA, { ...md, grant: viewOnly.id });
  assert.equal(byGrant.status, 200);
  assert.deepEqual(byGrant.json, supportsAnswer({ ...md, grant: { actions: ["view"], doc }, lang: "zh" }));
  assert.deepEqual(Object.keys(byGrant.json.answers), ["snapshot"], "its document's provider alone");
  const { actions: allowed } = byGrant.json.answers.snapshot;
  assert.deepEqual([allowed.view, allowed.source, allowed.locate, allowed.quote.no, allowed.quote.actions, allowed.edit.no, allowed.export.no], [true, true, true, "grant", ["request-grant"], "read-only-source", "format"]);
  assert.equal((await v2("supports", keyA, { ...md, grant: gA.id })).json.answers.snapshot.actions.quote, true, "a grant that gives it");
  // Another host's grant is none to ask by, as one of nobody's.
  for (const [key, id] of [[keyB, gA.id], [keyB, viewOnly.id], [keyA, gB.id], [keyA, "A".repeat(24)]]) {
    const answer = await v2("supports", key, { ...md, grant: id });
    assert.deepEqual([answer.status, answer.json], [404, nothing], "another's grant, or none's");
  }
  // No key, none.
  for (const key of [null, "0".repeat(64), management]) assert.equal((await ask("/__gallery/host/v2/supports", { key, body: md })).status, key === management ? 403 : 401);
  // A request of another shape: 400 and what is wrong, before any grant is looked at.
  for (const [what, body, field] of [
    ["no size", { name: "a.md" }, "size"], ["no name", { size: 1 }, "name"], ["a size below 0", { name: "a.md", size: -1, grant: "A".repeat(24) }, "size"],
    ["a grant's actions, not its id", { ...md, grant: ["view"] }, "grant"], ["an id of no grant's shape", { ...md, grant: "x" }, "grant"], ["a grant of null", { ...md, grant: null }, "grant"],
    ["another provider than the grant's document's", { ...md, grant: viewOnly.id, provider: "file" }, "provider"], ["a provider of none", { ...md, provider: "disk" }, "provider"],
    ["a format not the file's", { ...md, format: "csv" }, "format"], ["a language of none", { ...md, lang: "fr" }, "lang"], ["a language of null", { ...md, lang: null }, "lang"],
  ]) {
    const answer = await v2("supports", keyA, body);
    assert.deepEqual([answer.status, answer.json.ok, answer.json.reason], [400, false, "shape"], what);
    assert.ok(answer.json.problem.startsWith(`${field}:`), `${what}: ${answer.json.problem}`);
  }
  assert.equal((await v2("revoke", keyA, { grant: viewOnly.id })).status, 200);

  // The management key's lists and withdrawals; a list holds nothing that opens anything.
  const list = (await hosts("list")).json.hosts;
  assert.deepEqual(list.map((host) => host.id), [LOCAL_HOST, idA, idB]);
  assert.ok(list[1].snapshots >= 1 && list[1].panels === 64 && list[1].grants === 1, JSON.stringify(list[1]));
  const granted = (await hosts("grants", { host: idB })).json.grants;
  assert.deepEqual(granted.map((each) => [each.id, each.host, each.panels]), [[gB.id, idB, 2]]);
  assert.equal((await hosts("grants")).json.grants.length, 2);
  assert.equal((await hosts("grants", { host: "x" })).status, 400);
  assert.equal((await hosts("revoke", { host: idB })).status, 400, "nothing said of which");
  assert.equal((await hosts("revoke", { host: `h-${"0".repeat(20)}`, all: true })).status, 404);
  assert.deepEqual((await hosts("revoke", { host: idB, grant: gA.id })).json, nothing, "another host's grant under this one's name");
  assert.equal((await open(stays.json.address)).status, 200);
  assert.equal((await hosts("revoke", { host: idB, all: true })).json.closed.length, 2);
  assert.equal((await open(stays.json.address)).status, 404);
  assert.equal((await open((await v2("panel", keyA, { grant: gA.id })).json.address)).status, 200);

  // What goes wrong is said by its code: no key, address or word of a document in the log or the answer.
  const quoting = `${WORDS} /e/${new URL(opened[64].json.address).pathname.split("/")[2]}/ Bearer ${keyA} ${gA.id}`;
  fault = new Error(quoting);
  const broke = await open((await v2("panel", keyA, { grant: gA.id })).json.address);
  assert.deepEqual([broke.status, broke.text], [500, "Error"]);
  fault = null;
  const objects = path.join(data, "snapshots", "objects");
  fs.renameSync(objects, `${objects}-aside`);
  fs.writeFileSync(objects, "in the way");
  const refused = await v2("snapshot", keyA, sent);
  assert.deepEqual([refused.status, refused.json], [500, { ok: false, reason: "error" }]);
  fs.rmSync(objects);
  fs.renameSync(`${objects}-aside`, objects);
  const hostsFile = path.join(data, HOSTS_FILE);
  const registered = fs.readFileSync(hostsFile, "utf8");
  fs.rmSync(hostsFile);
  fs.mkdirSync(hostsFile);
  assert.deepEqual([(await v2("grant", keyA, want)).status, (await hosts("list")).status], [500, 500], "a registry that cannot be read lets nobody in");
  fs.rmdirSync(hostsFile);
  fs.writeFileSync(hostsFile, "{");
  assert.deepEqual([(await v2("grant", keyA, want)).status, (await hosts("add", { name: "丙" })).json.reason], [401, "registry"]);
  fs.writeFileSync(hostsFile, registered);
  assert.equal((await v2("grant", keyA, want)).status, 201);

  // A host removed while its bundle is coming in: none of it kept.
  const body = JSON.stringify(overHttp(bundle({ id: "late", file: "late.md", text: "# 迟到\n", resources: [] })));
  const late = await new Promise((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, path: "/__gallery/host/v2/snapshot", method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyA}` } }, (response) => {
      response.resume();
      response.on("end", () => resolve(response.statusCode));
    });
    request.on("error", reject);
    request.write(body.slice(0, 20));
    setTimeout(async () => {
      const removal = await hosts("remove", { host: idA });
      assert.equal(removal.status, 200);
      assert.equal(removal.json.host.name, "甲");
      assert.ok(removal.json.closed.length >= 1 && removal.json.grants.length >= 1 && removal.json.snapshots >= 1, JSON.stringify({ ...removal.json, closed: removal.json.closed.length }));
      request.end(body.slice(20));
    }, 150);
  });
  assert.equal(late, 401, "its key is nobody's by the time it is all here");
  assert.equal(fs.existsSync(path.join(data, "snapshots", "claims", `${idA}.json`)), false);
  for (const name of ["snapshot", "grant", "panel", "revoke", "dispose", "receipt", "supports"]) assert.equal((await v2(name, keyA, {})).status, 401, name);
  assert.equal((await open(opened[64].json.address)).status, 404, "its panels answer nothing");
  assert.equal((await hosts("remove", { host: idA })).status, 404);
  assert.equal((await hosts("remove", { host: LOCAL_HOST })).status, 400, "the built-in host stays");
  assert.equal((await v2("grant", keyB, want)).status, 201, "the other host goes on");
  assert.deepEqual((await hosts("list")).json.hosts.map((host) => host.id), [LOCAL_HOST, idB]);

  // Every line of the log, every answer.
  assert.ok(log.length >= 3, `lines were written: ${log.length}`);
  for (const line of log) assert.match(line, /^\[gallery\] (?:a host's request \([a-z0-9/]+\)|the embed source): [A-Za-z0-9_]+(?: \([A-Za-z0-9._-]+:\d+\))?$/, line);
  const told = new Set([a.json.key, b.json.key]);
  for (const { where, said } of answers) {
    assert.ok(!said.includes(management), `${where}: the management key`);
    assert.ok(!said.includes(WORDS), `${where}: a word of a document`);
    for (const key of told) if (said.includes(key)) assert.ok(where === HOSTS_ROUTE && JSON.parse(said).key === key && told.delete(key), `${where}: a host's key, given once`);
    if (!/\/panel$/.test(where)) assert.ok(!/\/e\//.test(said), `${where}: a panel's address`);
  }
  for (const line of log) for (const secret of [management, keyA, keyB, WORDS, gA.id, "/e/"]) assert.ok(!line.includes(secret), line);
  await new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
  await routes.close();
}

console.log("Checked the hosts kept apart: the registry (a key given once, its hash alone kept, a name one host's, a file not the registry's letting nobody in and never written over); one bundle of two hosts, withdrawn by its path, its content or whole by one and kept for the other, handed in again by one granting nothing to the other, read back after a restart, a claim that is none holding nothing, a withdrawal not written never said done, a removal stopped halfway ended at the next run, a host's quota letting go of its own alone (\"evicted\"), a host removed; a grant's checks, its end by disuse, by time and by a withdrawal of its own host's alone; v2's requests through a server: each key its own requests, another's grant, panel or snapshot answered as none, an unclear withdrawal none, panels past the most, what a panel can do answered from the table as the host's own grant lets it (another's none, a request of another shape 400 with its problem), a host removed while its bundle came in; no key, panel's address or word of a document in the log, a page or an answer.");
