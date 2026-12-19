import { EMBED_STREAM_GONE } from "../../../shared/embed.mjs";
import { EMBED_ACTIONS, PLACE_EVERY, PROBLEM_ACTIONS, createRequests, helloAnswer, problemFields, problemOfV1, wireCheck, wireEnvelope, wireReceipt } from "../../../shared/embed-wire.mjs";
import { relocateQuote, selectionQuote, wholeQuote2 } from "../../../shared/host-quote.mjs";
import { receiptFor } from "../../../shared/save-receipt.mjs";
import { codePoints } from "../../../shared/text-lines.mjs";
import { createApplyCard, ensureApplyStyle } from "../embed-apply.mjs";

// The second protocol's page (docs/folders.md "The embed's second protocol", "Its page": src/shared/embed-wire.mjs), over the
// transport the host opened (./transport.mjs: its frame's parent window, or the port it handed the page). Every message it takes is
// checked first (wireCheck: of this panel, of the page's generation, of a feature agreed), and every one it sends is checked
// before it goes: one the checker would drop is never sent, the page says problem `internal` instead (its detail the field, no
// word of the document); a request of the text page's it would drop (a save: askOf) says nothing, the text page's card says it.
// What it does, by message:
//   hello          the features both have (helloAnswer: the page's are its data's, `features`), answered with the page's
//                  generation; a host of no version 2 is told `unsupported`;
//   open           the look (theme, zoom; another language: the page loads again in it), the view (another the panel shows: the
//                  page loads that view, where the reader is, and the host's next hello finds it), the place; then `ready`: the
//                  session (its document's, opaque), the view and views, mode read (nothing edits here: blocks are edited in
//                  Gallery), the actions with their reasons and limits (the server's, src/shared/host-capabilities.mjs effective,
//                  with save or without as agreed), the document, its lines, no keys of its own; shown once that ready
//                  went (one the checker drops leaves the page hidden, saying nothing of itself, every ask answered internal);
//   reveal         a line, a heading, an offset, or a quote: of this version placed exactly, of another found again
//                  (relocateQuote: relocated, or ambiguous with its places to choose, or lost, both of which the page shows in
//                  a note with the ways on and says as problem version-mismatch); answered by `place` with what was `found`;
//   quoteRequest   the reader's selection now, as host-quote makes a quote (its words exactly the ones selected; their whole
//                  lines as `context` only when asked; of a data file's raw lines, the record its first line is of, `record`), or
//                  null; of a picture's page, the whole picture (its path and size), whatever is selected;
//   look, visibility, mode, prepareClose (a read-only page: nothing waited, it may close), revoke (the page shows nothing of
//                  the document any more, its ways on), dispose (emptied, nothing said any more);
//   changed        the host's words of a page that follows them (its data's `follows`: a buffer's) are another version: once
//                  the host's changes stop FOLLOW_WAIT ms (a run of them fetched FOLLOW_MOST ms after its first at the latest),
//                  the page fetches itself as it is now (the embed source's fresh/<view>, its own origin alone) and swaps the new
//                  words in where the old ones were, whole or not at all: the reader left at the line they were at, the same
//                  distance from the top, nothing focused, the page not loaded again (its generation the same), the kit's files
//                  the new words need loaded first. Not while it is hidden, not open yet, or a button is held (a selection being
//                  dragged): then, as soon as it is not. Its own version said again: nothing. A version the server has not yet:
//                  asked again (FOLLOW_TRIES times). Another view, another language or other features: the page loads again
//                  (move). The buffer gone (dropped, let go): the page of its problem, said as `problem`, loaded again at the next change. Nothing said back:
//                  the host knows what it put;
//   and of its own: `place` as the reader scrolls (at most every PLACE_EVERY ms, none while hidden), `selectionChanged` (the
//   selection's lines and characters, no word of it), `link` (a link of the web handed to a host that agreed links; else opened in
//   a window of its own), `action` (a way on of the host's the reader chose), `problem`.
// A page of a problem (its data's `problem`, a code in `wire.code`) answers open with it and shows its ways on as buttons: the
// page's own (reload, the source view, a reference copied) and, where the host agreed actions, the host's (said as `action`); the
// ways of the reader's words (keep-mine, take-theirs, copy-mine, save-as) never: nothing is typed on a page that edits nothing.
// A page of a text's lines on the text surface (`text`: ../embed-text.mjs's controller, as it comes; null where it did not load)
// says ready once its editor is up, in mode edit where its data, its abilities and the host let it (the host agreed save and asked
// edit; mode read where it did not: the host's `mode` switches it), with the keys it handles (ready.keys: save, find, undo, redo;
// find alone read only). Editing, it asks the host (save, read: createRequests, each answered by its `re`, a save's late answer
// kept for the batch it answers) and says dirty, saved and conflict (../embed-text.mjs); `changed` goes to its saver (read where
// nothing of the reader's waits, merged where it does), prepareClose to it (the composition ended, the batch given its time, what is
// left kept as the draft: closeReady by that); withdrawn with the reader's words not in the host's buffer, the words stay on the
// page (read only, the text page's card: 复制我的, 另存为文件), never the page of a problem over them, and nothing more is read or
// written (no save, no draft, the file's stream closed: H16). A file's panel whose stream breaks off and does not come back (the
// server gone, or started again: its panels are not there) says `disconnected`, a note with 重新连接 (the host's: it grants again
// and opens a new panel where the reader was). A read-only page
// of it that follows its host's words takes a newer version into its editor where the reader is (no page swapped in).

const QUOTE_SETTLE = 250;
const FOLLOW_WAIT = 300;
const FOLLOW_MOST = 2000;
const FOLLOW_TRIES = 5;
const KIT_WAIT = 8000;
const COPIED_SHOWN = 1400;
// (Past a stream the server ended and the browser asks again 3 s later, a runtime closed and made again: no note of that.)
const DISCONNECT_WAIT = 6000;
// (A file panel's stream closed or broken off: opened again this long after, as an event stream's retry was.)
const STREAM_AGAIN = 3000;
const CANDIDATES_SHOWN = 8;
// The ways a read-only page never offers: they are of words the reader typed.
const READER_WORDS = new Set(["keep-mine", "take-theirs", "copy-mine", "save-as"]);
const DOC_FIELDS = ["provider", "id", "path", "format", "version", "sha256"];

/**
 * The page's requests of the host (the text page's save and read) over `requests` (createRequests'), each checked as the host will
 * check it (`check(type, fields, id)`: wireCheck's answer of the message as it would go) and sent (`send(message)`: whether it
 * went); `closed()` the page withdrawn or emptied. Each resolves as its life ends (createRequests' done: a request not sent,
 * cancelled, which the text page waits out as the host's being away), "gone" where it could not be asked, or "unfit" (its `why`,
 * the checker's) where the checker drops it: never sent, nothing said to the host of it (no problem `internal` at each try), the
 * text page's card says so (its saver never sends it again as it is).
 */
export function askOf({ requests, check, send, closed = () => false }) {
  return (type, fields, { id } = {}) => {
    if (closed()) return Promise.resolve({ state: "gone" });
    let request;
    try {
      request = requests.send(type, { id });
    } catch {
      return Promise.resolve({ state: "gone" });
    }
    const checked = check(type, fields, request.id);
    if (!checked.ok) {
      requests.cancel(request.id);
      return Promise.resolve({ state: "unfit", why: `${type}: ${checked.why}${checked.at ? ` ${checked.at}` : ""}` });
    }
    if (!send(checked.message)) requests.cancel(request.id);
    return request.done;
  };
}

/**
 * The page speaking v2 over `transport` (./transport.mjs) of `view` (./view.mjs) and `config` (the page's data: `wire` its second
 * protocol's part, the server's): { take(data, meta) (a message the transport let through), openLink(url) (a link of the web the
 * reader clicked), dispose() }.
 */
export function startV2({ config, view, transport, text = null }) {
  const wire = config.wire ?? {};
  const words = wire.words ?? { problems: {}, actions: {}, notes: {} };
  const gen = config.gen;
  const offered = Array.isArray(config.features) ? config.features : [];
  const problemCode = config.problem ? wire.code ?? problemOfV1(config.problem) ?? "missing" : null;
  // A picture's page (its one view: no lines, no words to select; its quote the picture whole).
  const picture = config.view === "image";
  const views = (() => {
    const shown = (wire.abilities?.views ?? []).filter((each) => (each === "rendered" || each === "source") && !(config.fallback && each === "rendered"));
    return shown.includes(config.view) ? shown : [config.view, ...shown];
  })();
  let agreed = null; // the features both have, once the host said hello
  let ready = false;
  let broken = false; // its ready could not be said (the checker drops it): hidden, every ask answered internal
  let hidden = false;
  let revoked = false;
  let disposed = false;
  let lost = null; // the problem of its words gone while shown (a buffer dropped): every ask answered it
  let editor = null; // the text page's controller (../embed-text.mjs), once it came
  let writerSaid = null; // a file's panel: whether it writes the file, as its stream said last (said before its editor came too)
  const has = (feature) => Boolean(agreed?.includes(feature));
  // The page's requests of the host (a save, a read: the text page's), each answered by its re.
  const requests = createRequests({ gen });

  // ---------- what the page says ----------

  // `type` with `fields` to the host, checked as the host will check it; one the checker drops never goes: problem internal goes
  // instead (said with `re` where it answered one), unless `quiet` (the caller says what instead). Whether it went as it was.
  const post = (type, fields, { re, id, quiet = false } = {}) => {
    if (disposed) return false;
    const checked = wireCheck(wireEnvelope(type, { panel: config.panel, gen, id, re }, fields), "page", { panel: config.panel, gen, features: agreed ?? [] });
    if (checked.ok) return transport.post(checked.message);
    if (type !== "problem" && !quiet) {
      const failed = wireCheck(wireEnvelope("problem", { panel: config.panel, gen, re }, problemFields("internal", { actions: waysOf("internal"), detail: `${type}: ${checked.why}${checked.at ? ` ${checked.at}` : ""}` })), "page", { panel: config.panel, gen, features: agreed ?? [] });
      if (failed.ok) transport.post(failed.message);
    }
    return false;
  };
  // A request of the host's (the text page's save and read): askOf above.
  const ask = askOf({
    requests,
    check: (type, fields, id) => wireCheck(wireEnvelope(type, { panel: config.panel, gen, id }, fields), "page", { panel: config.panel, gen, features: agreed ?? [] }),
    send: (message) => !disposed && transport.post(message),
    closed: () => disposed || revoked,
  });
  const docRef = () => Object.fromEntries(DOC_FIELDS.filter((key) => typeof config.doc?.[key] === "string" && config.doc[key]).map((key) => [key, config.doc[key]]));
  const quoteDoc = () => {
    const doc = docRef();
    delete doc.format;
    return doc;
  };

  // ---------- the ways on ----------

  const canViewSource = () => !config.problem && config.view !== "source" && views.includes("source");
  // The ways of `given` (a problem's, PROBLEM_ACTIONS' by default) this page offers: its own that stand here, the host's where the
  // host agreed actions, none of the reader's words.
  function waysOf(code, given = PROBLEM_ACTIONS[code] ?? []) {
    return given.filter((name) => {
      // (The reader's words: copied where its text page holds words the host has not; a file of their own never, the host given no text.)
      if (READER_WORDS.has(name)) return (name === "copy-mine" || name === "save-as") && Boolean(editor?.hasWords());
      if (EMBED_ACTIONS[name] === "host") return has("actions");
      if (name === "view-source") return canViewSource();
      if (name === "copy-reference") return Boolean(config.doc?.path);
      if (name === "relocate") return false; // a note's places alone (below)
      return true;
    });
  }
  // What the place of the reader is, as a reference copied: `path:line · 版本 <8>` (./line-reference.mjs referenceHead's way).
  const reference = () => {
    const line = view.placeNow()?.line ?? 1;
    const version = config.doc?.sha256 ?? config.doc?.version ?? "";
    return `${config.doc?.path ?? ""}:${line}${version && words.notes.version ? ` · ${words.notes.version.replace("{0}", String(version).slice(0, 8))}` : ""}`;
  };
  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const box = document.createElement("textarea");
      box.value = text;
      box.setAttribute("readonly", "");
      box.style.cssText = "position:fixed;top:-1000px;opacity:0";
      document.body.append(box);
      box.select();
      let done = false;
      try {
        done = document.execCommand("copy");
      } catch {}
      box.remove();
      return done;
    }
  };
  // Way `name` chosen (a button's): the page's own done here, the host's said as `action`.
  async function choose(name, button) {
    if (disposed) return;
    if (EMBED_ACTIONS[name] === "host") {
      post("action", { name, doc: docRef() });
      return;
    }
    if (name === "save-as") return void editor?.saveAs?.();
    if (name === "copy-mine") {
      if ((await editor?.copyMine()) && button) {
        const was = button.textContent;
        button.textContent = words.notes.copied ?? was;
        window.setTimeout(() => { button.textContent = was; }, COPIED_SHOWN);
      }
      return;
    }
    if (name === "reload") location.reload();
    else if (name === "view-source") move({ view: "source" });
    else if (name === "copy-reference" && (await copy(reference())) && button) {
      const was = button.textContent;
      button.textContent = words.notes.copied ?? was;
      window.setTimeout(() => { button.textContent = was; }, COPIED_SHOWN);
    }
  }
  const button = (name, label, { primary = false, run = null } = {}) => {
    const made = document.createElement("button");
    made.type = "button";
    made.className = "embed-way";
    if (primary) made.dataset.primary = "";
    made.dataset.way = name;
    made.textContent = label ?? words.actions[name] ?? name;
    made.addEventListener("click", () => void (run ? run() : choose(name, made)));
    return made;
  };
  const waysBox = (names) => {
    const box = document.createElement("div");
    box.className = "embed-ways";
    names.forEach((name, at) => box.append(button(name, words.actions[name], { primary: at === 0 })));
    return box;
  };

  // The page of a problem: its words and its ways (none of the document left on it).
  function showProblem(code, { said = words.problems[code], ways = waysOf(code) } = {}) {
    let box = document.querySelector("main.embed-problem");
    if (!box || !config.problem) {
      box = document.createElement("main");
      box.className = "embed-problem";
      document.body.replaceChildren(box);
    }
    const line = document.createElement("p");
    line.textContent = said ?? words.problems.internal ?? code;
    box.replaceChildren(line);
    if (ways.length) box.append(waysBox(ways));
    view.show();
    return ways;
  }

  // The note over the page of a quote found again or not (its places to choose, the version it is of): one at a time.
  let note = null;
  const closeNote = () => {
    note?.remove();
    note = null;
  };
  function showNote(said, { places = [], ways = [] } = {}) {
    closeNote();
    note = document.createElement("div");
    note.className = "embed-note";
    note.setAttribute("role", "status");
    const text = document.createElement("span");
    text.className = "embed-note-text";
    text.textContent = said;
    note.append(text);
    for (const place of places.slice(0, CANDIDATES_SHOWN)) {
      const label = (place.lines.end > place.lines.start ? words.notes.lines : words.notes.line ?? "")?.replace("{0}", String(place.lines.start)).replace("{1}", String(place.lines.end));
      note.append(button("relocate", label, { run: () => relocateTo(place) }));
    }
    ways.forEach((name) => note.append(button(name, words.actions[name])));
    const close = button("close", words.notes.close ?? "×", { run: closeNote });
    close.classList.add("embed-note-close");
    note.append(close);
    document.body.append(note);
  }
  const relocateTo = (place) => {
    closeNote();
    const element = view.goTo(place.lines.start, 48);
    if (element) view.mark(element);
    lastPlace = "";
    post("place", { place: placeOrTop(), found: { state: "relocated", lines: place.lines } });
  };

  // ---------- 编辑副本, 应用到工作区 (a snapshot's: ../embed-apply.mjs) ----------

  let bar = null; // the bar of the two, once shown
  let card = null; // the card of 应用到工作区, on the page of it (its data's `apply`)
  let applied = false; // that card done: the bar from now on
  // A snapshot's page, ready (its `abilities` said): the card where the host bound a target and loaded this page of it, else the
  // bar of the ways its edit's refusal names (read-only-source: copy, apply) that the host takes (it agreed actions).
  function snapshotWays(abilities) {
    if (config.doc?.provider !== "snapshot" || problemCode || revoked || lost || disposed) return;
    if (config.apply && !applied) {
      ensureApplyStyle();
      card ??= createApplyCard({
        apply: config.apply, md: config.md ?? "", base: config.base, post, has, note: (said) => showNote(said),
        done: () => {
          applied = true;
          snapshotWays(abilities);
        },
        // (取消: this panel's page as it was, its view and language, where the reader is.)
        back: () => {
          const params = new URLSearchParams(location.search);
          params.delete("view");
          const query = params.toString();
          location.replace(`${config.base}${config.view}${query ? `?${query}` : ""}${location.hash}`);
        },
      });
      card.show();
      return;
    }
    const edit = abilities?.actions?.edit;
    const names = edit && edit !== true && edit.no === "read-only-source" ? waysOf(null, (edit.actions ?? []).filter((name) => name === "copy" || name === "apply")) : [];
    if (!names.length || bar) return;
    ensureApplyStyle();
    bar = document.createElement("div");
    bar.className = "embed-bar";
    bar.setAttribute("role", "toolbar");
    for (const name of names) bar.append(button(name, words.actions[name]));
    document.body.append(bar);
  }
  const closeWays = () => {
    bar?.remove();
    bar = null;
    card?.close();
  };

  // ---------- where the reader is ----------

  const placeOrTop = () => view.placeNow() ?? { view: config.view, line: 1, top: 0 };
  let placeTimer = 0;
  let lastPlace = "";
  const sayPlace = () => {
    placeTimer = 0;
    if (!ready || hidden || revoked || disposed) return;
    const place = view.placeNow();
    if (!place) return;
    const said = JSON.stringify(place);
    if (said === lastPlace) return;
    lastPlace = said;
    post("place", { place });
  };
  const placeSoon = () => {
    if (!placeTimer && ready && !hidden && !disposed) placeTimer = window.setTimeout(sayPlace, PLACE_EVERY);
  };
  // The page loaded again: another view, another language, where the reader is (the host's next hello finds it, the page's
  // generation one more).
  function move({ view: wanted = config.view, lang = null, place = view.placeNow() } = {}) {
    const query = lang ? `?lang=${encodeURIComponent(lang)}` : location.search;
    const hash = place ? `#line=${place.line}&top=${place.top ?? 0}` : "";
    // (The page of 应用到工作区's card, its card not done: that page again, in the view asked.)
    if (config.apply && !applied) return location.replace(`${config.base}apply?view=${encodeURIComponent(wanted)}${lang ? `&lang=${encodeURIComponent(lang)}` : ""}${hash}`);
    location.replace(`${config.base}${wanted}${query}${hash}`);
  }

  // ---------- what the reader selected ----------

  // The reader's selection as `selectionChanged` says it: its view, the lines a quote of it would name, how many characters it
  // has, no word of it; or null.
  const selectionNow = () => {
    if (picture) return null;
    // (A large text's windowed page: its own, of its rows; no words read.)
    if (editor?.windowed) return editor.selectionSaid();
    const quote = quoteNow({});
    if (!quote) return null;
    return { view: config.view, lines: quote.lines, chars: quote.cut?.total ?? codePoints(quote.text), kind: "text" };
  };
  let selectionTimer = 0;
  let lastSelection = "null";
  const saySelection = () => {
    selectionTimer = 0;
    if (!ready || hidden || revoked || disposed || !has("quote")) return;
    let selection = null;
    try {
      selection = selectionNow();
    } catch {
      selection = null;
    }
    const said = JSON.stringify(selection);
    if (said === lastSelection) return;
    lastSelection = said;
    post("selectionChanged", { selection });
  };
  // The reader's selection as a quote (host-quote's), asked as `asked` says (context, most, unit).
  const quoteNow = (asked) => {
    if (picture) return wholeQuote2(null, { doc: quoteDoc(), view: config.view, image: config.image ?? { path: config.doc?.path } });
    const range = view.selection();
    if (!range) return null;
    const options = { doc: quoteDoc(), context: asked.context ?? "none", unit: asked.unit ?? "cp", starts: view.startsOf(), ...(asked.most ? { most: asked.most } : {}) };
    if (view.sourceView) {
      const parts = view.sourceParts(range);
      const quote = parts ? selectionQuote(view.md, parts, { ...options, view: config.view === "raw" ? "raw" : "source" }) : null;
      // A data file's raw lines: the record (from 1) its first line is of, as the folders number them (docs/folders.md "Raw records").
      const index = quote && config.view === "raw" ? view.recordOf(quote.lines) : null;
      if (!index) return quote;
      const { locate, ...rest } = quote;
      return { ...rest, record: { index }, locate };
    }
    const parts = view.renderedParts(range);
    return parts ? selectionQuote(view.md, { units: parts.spans, words: parts.words }, { ...options, view: "rendered" }) : null;
  };

  // ---------- the host's messages ----------

  function hello(message) {
    const answer = helloAnswer(message, { features: offered });
    if (!answer) {
      post("problem", problemFields("unsupported", { actions: [] }));
      return;
    }
    agreed = answer.features;
    post("hello", { features: agreed }, { re: message.id });
    if (problemCode) showProblem(problemCode, { said: document.querySelector("main.embed-problem p")?.textContent || undefined });
  }

  let opening = null; // the open waiting for the text page's editor
  async function open(message) {
    // The look first, a page of a problem's too (its theme and zoom; its language the one it was sent in).
    const look = message.look ?? {};
    view.setLook(look);
    if (problemCode) {
      post("problem", problemFields(problemCode, { actions: showProblem(problemCode, { said: document.querySelector("main.embed-problem p")?.textContent || undefined }) }), { re: message.id });
      return;
    }
    if (revoked || lost) {
      post("problem", problemFields(lost ?? "revoked", { actions: waysOf(lost ?? "revoked") }), { re: message.id });
      return;
    }
    if (look.lang && look.lang !== config.lang) return move({ lang: look.lang, place: message.place ?? view.placeNow() });
    const wanted = message.want?.view;
    if (wanted && wanted !== config.view && views.includes(wanted)) return move({ view: wanted, place: message.place ?? view.placeNow() });
    // The text page's editor up first (its import, CodeMirror's): an open said meanwhile is the one answered.
    if (text && !editor) {
      const mine = (opening = message);
      editor = await text;
      if (opening !== mine || disposed || revoked || lost) return;
    }
    // (A file's panel: what its stream said of its writing before the editor came, the page's data of its making older: told now.)
    if (writerSaid !== null) editor?.writer?.(writerSaid);
    if (message.place) view.goTo(message.place.line, message.place.top ?? 0);
    const abilities = has("save") || !wire.abilitiesRead ? wire.abilities : wire.abilitiesRead;
    // Its mode: edit where its editor edits, the host agreed save, its abilities let it, and the host asked it.
    const edits = Boolean(editor?.canEdit()) && has("save") && abilities?.actions?.edit === true;
    if (edits && !editor.saves) await editor.start({ post, ask, note: (said) => showNote(said) });
    if (disposed || revoked || lost) return;
    const mode = edits && editor.saves && message.mode === "edit" && editor.writes?.() !== false ? "edit" : "read";
    editor?.setMode(edits && editor.saves ? message.mode : mode);
    // Shown, and ready, once the host was told so: a ready the checker drops (problem internal said instead) leaves the page
    // hidden, saying no place and no selection.
    broken = !post("ready", {
      session: wire.session, view: config.view, views, mode,
      actions: abilities?.actions, limits: abilities?.limits ?? [], ...(abilities?.by ? { by: abilities.by } : {}),
      doc: docRef(), lines: config.count ?? 1, keys: editor ? editor.keys(mode) : [],
    }, { re: message.id });
    if (broken) return;
    void editor?.putBack();
    view.show();
    // A file's panel (src/server/embed-file.mjs): another panel of the host's writes the file, or Gallery's own page has edits of it not saved yet: said in a line.
    if (config.gallery && editor?.writes?.() === false) showNote(config.gallery.notes?.notWriter ?? "");
    else if (config.gallery?.unsaved) showNote(config.gallery.notes?.unsaved ?? "");
    ready = true;
    lastPlace = "";
    sayPlace();
    followSoon();
    snapshotWays(abilities);
  }

  // Whether quote `quote` is of this page's version (its document's, where it names one).
  const ofThisVersion = (quote) => {
    const doc = quote.doc ?? {};
    if (doc.provider !== undefined && doc.provider !== config.doc?.provider) return false;
    if (doc.id !== undefined && String(doc.id) !== config.doc?.id) return false;
    if (typeof doc.sha256 === "string" && config.doc?.sha256) return doc.sha256 === config.doc.sha256;
    return doc.version !== undefined && String(doc.version) === config.doc?.version;
  };
  // Why the page answers an ask with a problem before it is ready: withdrawn, its words gone, its ready never said, or not open yet.
  const notReady = (message) => {
    const code = revoked ? "revoked" : lost ?? (broken ? "internal" : "busy");
    post("problem", problemFields(code, { actions: waysOf(code) }), { re: message.id });
  };
  function reveal(message) {
    if (!ready || revoked) return notReady(message);
    closeNote();
    if (editor?.windowed) return void revealWindowed(message);
    let found;
    // A picture's page: a quote of this very picture is where the page is; anything else, nothing of it to put the reader at.
    if (picture) {
      found = message.quote?.view === config.view && ofThisVersion(message.quote) ? { state: "exact" } : { state: "lost" };
      const place = placeOrTop();
      lastPlace = JSON.stringify(place);
      post("place", { place, found }, { re: message.id });
      return;
    }
    if (message.quote) {
      const { quote } = message;
      if (quote.view !== "image" && ofThisVersion(quote)) found = { state: "exact", lines: { start: quote.lines.start, end: quote.lines.end } };
      else {
        const again = relocateQuote(quote, view.md);
        found = again.state === "relocated" ? { state: "relocated", lines: again.lines } : again.state === "ambiguous" ? { state: "ambiguous", count: again.count } : { state: "lost" };
        if (again.state === "ambiguous" || again.state === "lost") {
          const ways = waysOf("version-mismatch", ["open-version"]);
          showNote(again.state === "ambiguous" ? words.notes.ambiguous?.replace("{0}", String(again.count)) ?? "" : words.notes.lost ?? "", { places: again.state === "ambiguous" ? again.candidates : [], ways });
          post("problem", problemFields("version-mismatch", { actions: [...(again.state === "ambiguous" ? ["relocate"] : []), ...ways] }));
        }
      }
      if (found.lines) {
        const element = view.goTo(found.lines.start, 48);
        if (element) view.mark(element);
      }
    } else {
      const line = message.line ?? (message.offset !== undefined ? view.offsetLine(message.offset) : view.headingLine(message.heading));
      const element = line ? view.goTo(line, 48) : null;
      if (element) view.mark(element);
      else found = { state: "lost" };
    }
    const place = placeOrTop();
    lastPlace = JSON.stringify(place);
    post("place", { place, ...(found ? { found } : {}) }, { re: message.id });
  }

  // A reveal on a large text's windowed page (../embed-stream.mjs): its line asked of its window where an offset says it; a quote of
  // another version never found again here (its words are never all on the page): the note says why.
  async function revealWindowed(message) {
    let done = {};
    try {
      done = await editor.reveal(message, { ofThisVersion });
    } catch {
      done = { found: { state: "lost" } };
    }
    if (!ready || revoked || disposed) return;
    if (done.large) {
      const ways = waysOf("version-mismatch", ["open-version"]);
      showNote(words.notes.large ?? words.notes.lost ?? "", { ways });
      post("problem", problemFields("version-mismatch", { actions: ways }));
    }
    const place = placeOrTop();
    lastPlace = JSON.stringify(place);
    post("place", { place, ...(done.found ? { found: done.found } : {}) }, { re: message.id });
  }

  // Request `message` answered with `quote` (none: why, `problem`, where one is said); one the checker drops said internal.
  const answerQuote = (message, quote, problem = null) => {
    if (!post("quote", { quote, ...(problem && !quote ? { problem } : {}) }, { re: message.id, quiet: true })) post("quote", { quote: null, problem: "internal" }, { re: message.id });
  };
  function quoteRequest(message) {
    if (!ready || revoked) return notReady(message);
    // (A large text's windowed page: its quote of whole lines read of its window.)
    if (editor?.windowed) {
      void editor.quote(message, { doc: quoteDoc() }).catch(() => ({ quote: null, problem: "internal" })).then(({ quote: made = null, problem: why = null } = {}) => {
        if (ready && !revoked && !disposed) answerQuote(message, made, why);
      });
      return;
    }
    let quote = null;
    try {
      quote = quoteNow(message);
    } catch {
      quote = null;
    }
    answerQuote(message, quote);
  }

  function revoke() {
    // (Its words the host has not: they stay on the page, read only, said with a note; else the page of the problem.)
    const kept = Boolean(editor?.hasWords());
    revoked = true;
    ready = false;
    window.clearTimeout(placeTimer);
    window.clearTimeout(followTimer);
    window.clearTimeout(selectionTimer);
    closeNote();
    // (Nothing heard of the file any more either.)
    stream?.close();
    stream = null;
    closeWays();
    if (kept) {
      // (The ways said before the editor stops: its words there still. Its card says them, 复制我的 and 另存为文件.)
      const ways = waysOf("revoked");
      editor.revoked();
      post("problem", problemFields("revoked", { actions: ways }));
      return;
    }
    editor?.revoked();
    const ways = showProblem("revoked", { said: words.notes.revoked ?? words.problems.revoked });
    post("problem", problemFields("revoked", { actions: ways }));
  }

  // ---------- the host's words changed (a page that follows them) ----------

  let wanted = null; // the version the host said last, not shown yet
  let firstHeard = 0; // when the run of changes not fetched yet began
  let followTimer = 0;
  let following = false;
  let tries = 0;
  let pressed = false;
  const shownVersion = () => config.doc?.version ?? null;
  function changed(message) {
    if (!config.follows || revoked) return;
    // A page that saves: its saver's (read when nothing of the reader's waits, merged when it does), never a page swapped in.
    if (!problemCode && !lost && editor?.saves && editor.changed(message)) return;
    // (A page of a problem, its words not there as it was sent or gone since (dropped, let go): loaded again, the host's new ones
    // in it.)
    if (problemCode || lost) {
      location.reload();
      return;
    }
    if (message.version === shownVersion() && (message.sha256 === undefined || message.sha256 === config.doc?.sha256)) {
      wanted = null;
      return;
    }
    wanted = message.version;
    tries = 0;
    followSoon();
  }
  // The fetch once the host's changes stop FOLLOW_WAIT ms, or FOLLOW_MOST ms after the first of them.
  function followSoon() {
    if (wanted === null || disposed || revoked || lost) return;
    window.clearTimeout(followTimer);
    if (!firstHeard) firstHeard = Date.now();
    followTimer = window.setTimeout(follow, Math.max(0, Math.min(FOLLOW_WAIT, firstHeard + FOLLOW_MOST - Date.now())));
  }
  async function follow() {
    followTimer = 0;
    if (wanted === null || disposed || revoked || lost) return;
    // (Taken up again as it shows, as it is open, as the button is let go, as the fetch before is done.)
    if (!ready || hidden || pressed || following) return;
    firstHeard = 0;
    const asked = wanted;
    following = true;
    let outcome = "failed";
    try {
      outcome = await fetchAndSwap();
    } catch {
      outcome = "failed";
    } finally {
      following = false;
    }
    if (disposed || revoked || lost || outcome === "moved" || outcome === "gone") return;
    if (wanted === shownVersion()) {
      wanted = null;
      return;
    }
    // Another version said meanwhile: its own run. The one asked not there yet (the host said it before the server had it), or
    // the fetch failed: asked again, a few times.
    if (wanted !== asked) return followSoon();
    if (++tries < FOLLOW_TRIES) followSoon();
    else wanted = null;
  }
  // The page as it is now, fetched and swapped in (above): "swapped", "same" (the version shown already), "moved", "gone" (no
  // such panel any more: nothing to show), "problem" or "failed".
  async function fetchAndSwap() {
    const response = await fetch(`${config.base}fresh/${config.view}`, { cache: "no-store", credentials: "omit", redirect: "error" });
    if (response.status === 404) {
      wanted = null;
      return "gone";
    }
    if (!response.ok) return "failed";
    const next = new DOMParser().parseFromString(await response.text(), "text/html");
    const data = JSON.parse(next.getElementById("gallery-embed")?.textContent ?? "null");
    if (!data || typeof data !== "object" || disposed || revoked) return "failed";
    if (data.problem) return gone(data);
    if (data.doc?.version === shownVersion() && data.doc?.sha256 === config.doc?.sha256) return "same";
    // A text page's editor: the newer words taken into it where the reader is (its view, its language, its features the same).
    if (editor) {
      if (data.view !== config.view || data.lang !== config.lang || JSON.stringify(data.features) !== JSON.stringify(config.features) || typeof data.textModule !== "string" || Boolean(data.windowed) !== Boolean(config.windowed)) {
        move({});
        return "moved";
      }
      for (const key of ["doc", "artifact", "md", "count", "lines", "headings", "header", "bom", "windowed"]) config[key] = data[key];
      if (data.wire) Object.assign(wire, { abilities: data.wire.abilities ?? null, abilitiesRead: data.wire.abilitiesRead ?? null });
      editor.showFresh();
      view.refresh();
      lastPlace = "";
      sayPlace();
      return "swapped";
    }
    // (The words' main, the body's own: a rendered page's or its source view's, whose classes say which.)
    const now = document.querySelector("body > main");
    const made = next.querySelector("body > main");
    const alike = data.view === config.view && (data.fallback ?? null) === (config.fallback ?? null) && data.lang === config.lang && JSON.stringify(data.features) === JSON.stringify(config.features);
    if (!alike || !now || !made || now.className !== made.className) {
      move({});
      return "moved";
    }
    await kitOf(next);
    if (disposed || revoked || lost) return "failed";
    const place = view.placeNow();
    const taken = document.importNode(made, true);
    now.replaceWith(taken);
    if (next.title) document.title = next.title;
    for (const key of ["doc", "artifact", "md", "count", "lines", "headings", "header"]) config[key] = data[key];
    if (data.wire) Object.assign(wire, { abilities: data.wire.abilities ?? null, abilitiesRead: data.wire.abilitiesRead ?? null });
    view.refresh();
    if (place) view.goTo(place.line, place.top ?? 0);
    // What the kit starts with the page (its code blocks, its formulas) started of the words swapped in.
    try {
      window.DocKit?.mount?.(document);
      window.DocMath?.render?.(taken);
    } catch {}
    lastPlace = "";
    sayPlace();
    return "swapped";
  }
  // The kit's files the page `next` names that this one has not loaded: its styles, then its scripts in their order, each waited
  // for (KIT_WAIT ms at most), before its words come in (a code block highlighted, a formula drawn as they show).
  async function kitOf(next) {
    const loaded = (element) => new Promise((resolve) => {
      const done = () => resolve();
      element.addEventListener("load", done, { once: true });
      element.addEventListener("error", done, { once: true });
      window.setTimeout(done, KIT_WAIT);
    });
    const waits = [];
    const hrefs = new Set([...document.querySelectorAll('link[rel="stylesheet"][href]')].map((link) => link.getAttribute("href")));
    for (const link of next.querySelectorAll('link[rel="stylesheet"][href]')) {
      if (hrefs.has(link.getAttribute("href"))) continue;
      const made = document.createElement("link");
      for (const { name, value } of link.attributes) made.setAttribute(name, value);
      waits.push(loaded(made));
      document.head.append(made);
    }
    const srcs = new Set([...document.querySelectorAll("script[src]")].map((script) => script.getAttribute("src")));
    for (const script of next.querySelectorAll("script[src]")) {
      if (srcs.has(script.getAttribute("src"))) continue;
      const made = document.createElement("script");
      for (const { name, value } of script.attributes) made.setAttribute(name, value);
      made.async = false;
      waits.push(loaded(made));
      document.body.append(made);
    }
    await Promise.all(waits);
  }
  // Its words gone (a buffer dropped or let go) as `data` says: the page of its problem, said to the host.
  function gone(data) {
    lost = data.wire?.code ?? problemOfV1(data.problem) ?? "missing";
    wanted = null;
    ready = false;
    window.clearTimeout(placeTimer);
    window.clearTimeout(selectionTimer);
    closeNote();
    const ways = showProblem(lost);
    post("problem", problemFields(lost, { actions: ways }));
    return "problem";
  }

  async function prepareClose(message) {
    if (editor?.saves) {
      const fields = await editor.prepareClose(message);
      post("closeReady", { ...fields, place: ready ? view.placeNow() : null }, { re: message.id });
      return;
    }
    post("closeReady", { receipt: wireReceipt(receiptFor({}, null)), state: "nothing", place: ready ? view.placeNow() : null, canClose: true }, { re: message.id });
  }

  function take(data, { via, ports } = {}) {
    if (disposed) return;
    const checked = wireCheck(data, "host", { panel: config.panel, gen, features: agreed ?? [] });
    if (!checked.ok) return;
    const message = checked.message;
    switch (message.type) {
      case "port":
        // The host's port, once, before the page said it is ready (./transport.mjs: from the host's window alone).
        if (via === "window" && !ready && transport.canTakePort(ports)) transport.takePort(ports[0]);
        return;
      case "hello":
        return hello(message);
      case "dispose":
        return dispose();
    }
    if (!agreed) return;
    switch (message.type) {
      case "open":
        return open(message);
      case "reveal":
        return reveal(message);
      case "quoteRequest":
        return quoteRequest(message);
      case "look":
        view.setLook(message);
        if (message.lang && message.lang !== config.lang && ready) move({ lang: message.lang });
        return;
      case "visibility":
        hidden = message.hidden;
        if (hidden) {
          window.clearTimeout(placeTimer);
          placeTimer = 0;
          view.forget();
        } else {
          lastPlace = "";
          sayPlace();
          followSoon();
        }
        return;
      case "prepareClose":
        return prepareClose(message);
      case "revoke":
        return revoke();
      case "changed":
        return changed(message);
      case "receipt":
      case "content": {
        // An answer to the page's save or read: its request's alone (a late save's kept for the batch it answers).
        const taken = requests.take(message);
        if (taken.state === "late") editor?.late(message);
        return;
      }
      case "mode": {
        // A page that edits stays read unless its editor edits and the host agreed save; one that edits nothing stays read.
        if (!ready || !editor?.saves) return;
        const abilities = has("save") || !wire.abilitiesRead ? wire.abilities : wire.abilitiesRead;
        editor.setMode(message.mode === "edit" && abilities?.actions?.edit === true ? "edit" : "read");
        return;
      }
      default:
        return;
    }
  }

  function dispose() {
    disposed = true;
    ready = false;
    editor?.dispose();
    requests.close();
    window.clearTimeout(placeTimer);
    window.clearTimeout(selectionTimer);
    window.clearTimeout(followTimer);
    transport.close();
    // (A file's stream: closed, never opened again.)
    stream?.close();
    stream = null;
    view.dispose();
  }

  view.listen(window, "scroll", placeSoon, { passive: true });
  // (A page that scrolls in a box of its own, a large text's windowed page: its scroll as the window's.)
  view.listen(document, "scroll", (event) => { if (event.target !== document) placeSoon(); }, { capture: true, passive: true });
  view.listen(window, "resize", placeSoon, { passive: true });
  // (A button held: a selection being dragged, which words swapped in would end. Its change waits for it.)
  view.listen(document, "pointerdown", () => { pressed = true; }, true);
  for (const type of ["pointerup", "pointercancel"]) view.listen(window, type, () => {
    pressed = false;
    if (wanted !== null && !followTimer) followSoon();
  }, true);
  view.listen(document, "selectionchange", () => {
    window.clearTimeout(selectionTimer);
    selectionTimer = window.setTimeout(saySelection, QUOTE_SETTLE);
  });
  // A file Gallery opens (src/server/embed-file.mjs): its versions heard on the panel's own stream (/e/<capability>/events, a
  // WebSocket: never one of the six connections a browser keeps to one origin, which a host's sixth file panel's event stream took
  // the last of, every panel's saves then waiting forever): a page that saves tells its saver (read when nothing of the reader's
  // waits, merged when it does), any other follows it as a host's change; whether this panel writes the file, its editor told.
  // Closed by the server (its runtime closed, Gallery going) or broken off, opened again STREAM_AGAIN ms later.
  let stream = null;
  if (config.gallery?.events && !config.problem && typeof WebSocket === "function") {
    const address = new URL(`${config.base}events`, location.href);
    address.protocol = address.protocol === "https:" ? "wss:" : "ws:";
    let socket = null;
    let ended = false;
    let again = 0;
    // Broken off (the server gone, or started again without this panel): said once it has not come back in DISCONNECT_WAIT ms, or at
    // once where Gallery has no such panel (closed with EMBED_STREAM_GONE: asked no more); said no more as it is back.
    let away = 0;
    let saidAway = false;
    const sayAway = () => {
      window.clearTimeout(away);
      away = 0;
      if (disposed || revoked || ended || saidAway) return;
      saidAway = true;
      const ways = waysOf("disconnected", ["reconnect", "copy-mine", "save-as"]);
      showNote(words.problems.disconnected ?? "", { ways });
      post("problem", problemFields("disconnected", { actions: ways }));
    };
    const heard = (data) => {
      const [kind, value] = String(data).split(" ");
      if (kind === "writer") {
        writerSaid = value === "1";
        // (It writes now: the line that said another window does goes.)
        if (writerSaid && note && note.querySelector(".embed-note-text")?.textContent === (config.gallery.notes?.notWriter ?? "")) closeNote();
        return void editor?.writer?.(writerSaid, (said) => showNote(said));
      }
      if (kind !== "changed" || !/^[0-9a-f]{16}$/.test(value ?? "") || disposed || revoked) return;
      if (editor?.saves) return void editor.heard(value);
      changed({ version: `h:${value}` });
    };
    const open = () => {
      again = 0;
      if (ended || disposed || revoked) return;
      const made = new WebSocket(address.href);
      socket = made;
      made.onopen = () => {
        if (socket !== made) return;
        window.clearTimeout(away);
        away = 0;
        if (!saidAway) return;
        saidAway = false;
        if (note && note.querySelector(".embed-note-text")?.textContent === (words.problems.disconnected ?? "")) closeNote();
      };
      made.onmessage = (event) => {
        if (socket === made && typeof event.data === "string") heard(event.data);
      };
      made.onclose = (event) => {
        if (socket !== made || ended) return;
        socket = null;
        if (event.code === EMBED_STREAM_GONE) {
          sayAway();
          ended = true;
          return;
        }
        if (!away) away = window.setTimeout(sayAway, DISCONNECT_WAIT);
        if (!again) again = window.setTimeout(open, STREAM_AGAIN);
      };
    };
    stream = {
      close() {
        ended = true;
        window.clearTimeout(again);
        window.clearTimeout(away);
        socket?.close();
        socket = null;
      },
    };
    open();
    addEventListener("pagehide", () => stream?.close(), { once: true });
  }

  return {
    take,
    /** A link of the web the reader clicked: the host's to open where it agreed links (and the link says), else a window of its own. */
    openLink(url) {
      if (ready && has("links") && post("link", { href: url.href }, { quiet: true })) return;
      window.open(url.href, "_blank", "noopener,noreferrer");
    },
    dispose,
  };
}
