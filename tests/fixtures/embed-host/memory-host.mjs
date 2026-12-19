import { sha256 } from "./host.mjs";

// A host whose files are in its memory alone (docs/folders.md "The mock host", "The buffers"): a host of the second protocol
// (./host.mjs v2(), registered with Gallery's management key) that holds its documents nowhere but here (no disk of its, no path
// of any disk: an editor's unsaved draft, a file of a remote machine), and hands each to Gallery as a buffer
// (POST /__gallery/host/v2/buffer): its words as they are now, a version of its own making, its pictures its own files (the bytes
// it holds beside it). A write is a put of another version; the pages that show it are the host's to tell (`changed`, which its
// page says to each panel's frame: ./index.html v2(), ./index-v2.html through the SDK). It edits as a host does that lets a panel
// save (the feature save): each save its page asks (the SDK's onSave: { id, editGen, version, plan: { kind: "units", base, edits } })
// applied to the words it holds when their hash is the plan's base and handed to Gallery again as another version (applied, its
// version and hash), a conflict otherwise (nothing written: the words and version it holds now), each request's id answered once (a
// retry, of this page or of the next, given the same answer and nothing applied twice); each read (onRead) answered by the words.
//   createMemoryHost(v2, { files, workspace, origin })  `files`: { [path]: string (a text's words) | Buffer (a picture's bytes) }
//   → { files (the Map it holds), version(path), put(path, { id }), write(path, words), grant(path, { actions }), panel(path, {
//   actions, view, place, lang }), drop(path), save(path, ask), read(path), saves (each save asked: { path, id, editGen, answer }),
//   refuse (a reason: every save refused with it until set back to null) }; each request answers its { status, json }, put and
//   write their version beside; save its answer ({ state: "applied", version, sha256 } | { state: "conflict", version, text, sha256 }
//   | { state: "refused", reason }), read { text, version, sha256 }.

/** A host of files in memory over host `v2` (./host.mjs v2()'s), framing its panels from `origin` (its page's). */
export function createMemoryHost(v2, { files = {}, workspace = "memory", origin }) {
  if (!v2?.buffer || typeof origin !== "string") throw new Error("a memory host needs a host of v2 and its page's origin");
  const held = new Map(Object.entries(files));
  const versions = new Map(); // path -> the version Gallery was last handed
  let made = 0;
  const pictures = () => [...held].filter(([, value]) => Buffer.isBuffer(value)).map(([where, bytes]) => ({ path: where, sha256: sha256(bytes), bytes: bytes.toString("base64") }));
  const put = async (where, { id = where } = {}) => {
    const words = held.get(where);
    if (typeof words !== "string") throw new Error(`no words at ${where}`);
    const version = `m-${++made}`;
    const answer = await v2.buffer({ action: "put", id, path: where, version, text: words, sha256: sha256(Buffer.from(words, "utf8")), resources: pictures() });
    if (answer.status === 200 || answer.status === 201) versions.set(where, version);
    return { ...answer, version };
  };
  const answered = new Map(); // a save's request id -> its answer
  const saves = [];
  const self = {
    files: held,
    version: (where) => versions.get(where) ?? null,
    put,
    /** The words of `where` written (in memory) and handed to Gallery again: another version. */
    write(where, words) {
      held.set(where, words);
      return put(where);
    },
    grant: (where, { actions = ["view", "quote"] } = {}) => v2.grant({ workspace, doc: { provider: "buffer", id: where }, actions, origin }),
    async panel(where, { actions, view = null, place = null, lang = null } = {}) {
      const granted = await v2.grant({ workspace, doc: { provider: "buffer", id: where }, actions: actions ?? ["view", "quote"], origin });
      if (granted.status !== 201) return granted;
      const answer = await v2.panel({ grant: granted.json.grant.id, ...(view ? { view } : {}), ...(place ? { place } : {}), ...(lang ? { lang } : {}) });
      return { ...answer, grant: granted.json.grant };
    },
    drop: (where) => v2.buffer({ action: "drop", buffer: where }),
    saves,
    refuse: null,
    /** Save `ask` (the SDK's SaveAsk) of buffer `where`, answered as above. */
    async save(where, ask) {
      const id = String(ask?.id ?? "");
      if (answered.has(id)) return answered.get(id);
      const words = held.get(where);
      const hash = typeof words === "string" ? sha256(Buffer.from(words, "utf8")) : null;
      let answer;
      if (typeof words !== "string") answer = { state: "refused", reason: "missing" };
      else if (self.refuse) answer = { state: "refused", reason: self.refuse };
      else if (ask?.plan?.kind !== "units" || ask.plan.base !== hash || !Array.isArray(ask.plan.edits)) answer = { state: "conflict", version: versions.get(where) ?? "", text: words, sha256: hash };
      else {
        const next = [...ask.plan.edits].sort((a, b) => b.start - a.start).reduce((out, { start, end, text }) => out.slice(0, start) + text + out.slice(end), words);
        held.set(where, next);
        const wrote = await put(where);
        answer = wrote.status === 200 || wrote.status === 201 ? { state: "applied", version: wrote.version, sha256: sha256(Buffer.from(next, "utf8")) } : { state: "refused", reason: wrote.json?.reason ?? "buffer" };
      }
      // (A refusal of a reason that passes is not kept: the page sends it again, and it is taken then.)
      if (answer.state !== "refused" || answer.reason === "missing") answered.set(id, answer);
      saves.push({ path: where, id, editGen: ask?.editGen ?? null, answer });
      return answer;
    },
    /** The words of buffer `where` as a panel's page reads them. */
    read(where) {
      const words = held.get(where);
      if (typeof words !== "string") throw new Error(`no words at ${where}`);
      return { text: words, version: versions.get(where) ?? "", sha256: sha256(Buffer.from(words, "utf8")) };
    },
  };
  return self;
}
