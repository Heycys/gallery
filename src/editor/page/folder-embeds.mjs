import { t } from "../../shared/i18n/index.mjs";
import { UI_ICONS } from "../../shared/ui-icons.mjs";
import { workspaceAddress } from "../../shared/workspace-address.mjs";

// A vault's embeds of notes on its Markdown page (docs/folders.md "Embeds of notes"; Obsidian alignment S10, E14 of the alignment
// table): an `![[笔记]]`, `![[笔记#小节]]` or `![[笔记#^id]]` is a read-only atom of the page (render.mjs: its words the link's, what a
// commit writes of it the file's own, ATOM_SOURCE), shown opened as Obsidian's reading view shows it: the atom a box with a line of
// the accent down its left (2px), its words the box's title (16px, 600), the note's words under them read only, a button at its
// top right corner that opens the note, the words no higher than 4000px (scrolled past that). What each shows is the folder's
// runtime's (GET /__gallery/folder/embeds: src/server/folder-embeds.mjs, the note's view made safe, its embeds opened in it up to
// five levels, one that would show its page again or a note it is in, one past those levels, a line saying why).
//
// Nothing of it is the file's or the editor's: the box's title and button and the note's words are nodes of the page's own in the
// atom (data-doc-dev, data-ge-embed, never written: a commit writes an atom by its source, and undo's snapshots leave them out:
// core.mjs ownHTML), the atom marked data-ge-embed-open, which the kit's obsidian.css draws as a box. The editor builds an atom
// again from the file as it opens its block (core.mjs prepareBlock), an undo puts its block's HTML back: the box is put in again as
// the page changes (a MutationObserver), from what the runtime answered; asked again of the runtime when the page comes to have
// another embed, when the folder says a note shown changed (its stream's "embeds": doc-embeds-changed) or a file of the folder
// came, went or was renamed ("links": doc-links-changed). The HTML the runtime answers is read as a template's (inert) and walked
// once more before it is shown: anything that runs (a script, a frame, an event's attribute, a javascript: address) never
// reaches the page, whatever the server said. Its formulas and code drawn by the kit as the page's are (DocMath, DocCode).
// A page whose <html> says no vault's Markdown page (data-ge-obsidian="markdown", the runtime's vaultLook) is left as it is.

const HOST = '.doc-md-atom[data-md-kind="embed"][data-md-href]';
const OPEN = "data-ge-embed-open";
const PART = "data-ge-embed";
const FROM = "data-ge-embed-from";
const NESTED = "data-ge-embed-part";
// What one question names at most (its address kept short), as folder-links.mjs asks.
const ASKED_MOST = 40;
const ASKED_LONGEST = 1500;
const ASKED_URL = 6000;

// Why an embed is not opened (the runtime's `why`).
const SAID = {
  self: () => t("这里嵌入的是这一页自己，不再展开。"),
  cycle: () => t("这里会循环嵌入，不再展开。"),
  deep: () => t("嵌入超过 5 层，不再展开。"),
  many: () => t("这一页嵌入的内容太多，后面的不再展开。"),
  large: () => t("这篇笔记太大，不在这里展开。"),
  unreadable: () => t("这篇笔记读不出来。"),
  section: () => t("笔记里没有找到这一节。"),
  block: () => t("笔记里没有找到这一块。"),
};

// Never shown of what the runtime answers (a second look after its own): what runs, what loads a page, what takes input.
const DROPPED = "script, style, link, meta, base, iframe, frame, frameset, object, embed, applet, form, input, button, select, textarea, option, template, noscript, noembed, noframes, svg, math, canvas, audio, video, source, track, portal, dialog, xmp, plaintext, param";
const KEPT_MARKS = new Set(["data-ge-src", "data-ge-missing", NESTED]);
const UNSAFE_ADDRESS = /^[\u0000- ]*(?:javascript|vbscript|data|file):/i;

/** The runtime's HTML `html` of a note shown, as nodes of `document` (above: inert, walked once more). */
export function embedFragment(document, html) {
  const template = document.createElement("template");
  template.innerHTML = String(html ?? "");
  const content = template.content;
  for (const node of content.querySelectorAll(DROPPED)) node.remove();
  for (const element of content.querySelectorAll("*")) {
    for (const { name, value } of [...element.attributes]) {
      const lower = name.toLowerCase();
      const address = lower === "href" || lower === "src" || lower === "action" || lower === "xlink:href" || lower === "poster";
      const own = lower.startsWith("data-ge-") ? !KEPT_MARKS.has(lower) : lower === "data-doc-dev";
      const picture = lower === "src" && element.localName === "img" && /^data:image\/svg\+xml,/i.test(value.trim());
      if (lower.startsWith("on") || own || lower === "id" || lower === "contenteditable" || lower === "tabindex" || lower === "srcset" || lower === "srcdoc" || lower === "formaction" || (address && !picture && UNSAFE_ADDRESS.test(value))) element.removeAttribute(name);
    }
  }
  return document.importNode(content, true);
}

/**
 * Where a press on `target` stands as to the embeds of the page (followFolderLinks' question): null for none of their own nodes
 * (the page's text, an atom not opened: as any link); { none: true } for an opened box anywhere but on a link of it (its title, the
 * atom's own words, no link: its button opens it; the note's words; nobody's here: nothing opens); else the link to follow and the
 * document it leads from (`from`: a note shown, null the page): its button `{ wiki: its atom's }` from what holds the atom, a
 * wikilink or an embed not opened of the note `{ wiki }`, a Markdown link of it `{ link }`.
 */
export function embedLinkAt(target) {
  const own = target?.closest?.(`[${PART}]`);
  const opened = target?.closest?.(`[${OPEN}]`);
  if (!own && !opened) return null;
  if (opened && (!own || own.contains(opened))) return { none: true };
  const fromOf = (node) => node?.parentElement?.closest(`[${FROM}]`)?.getAttribute(FROM) ?? null;
  if (own.getAttribute(PART) === "link") {
    const host = own.parentElement;
    return { wiki: host?.getAttribute("data-md-href") ?? "", from: fromOf(host) };
  }
  const content = target.closest(`[${FROM}]`);
  if (!content || !own.contains(content)) return { none: true };
  const from = content.getAttribute(FROM);
  const wiki = target.closest("[data-md-href]");
  if (wiki && content.contains(wiki)) return { wiki: wiki.getAttribute("data-md-href") ?? "", from };
  const link = target.closest("a[href]");
  if (link && content.contains(link)) return { link, from };
  return { none: true };
}

/** Whether `element` is in the note an embed shows (none of the page's own text: its links are asked from that note). */
export const inEmbed = (element) => Boolean(element?.closest?.(`[${PART}]`));

const svgOf = (icon) => `<svg viewBox="0 0 ${icon.box} ${icon.box}" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon.body}</svg>`;

/** Show the embeds of notes of this page (the document `slug`'s) opened, as above. */
export function showFolderEmbeds({ slug }) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (root.getAttribute("data-ge-obsidian") !== "markdown") return;
  const answers = new Map(); // an embed's inside -> { key, parts } (shown opened), null (a link), undefined while asked
  const shown = new WeakMap(); // an atom -> the part it shows now
  let stopped = false;

  const hosts = (scope = document) => [...scope.querySelectorAll(`main ${HOST}`)].filter((atom) => !atom.parentElement?.closest(`[${PART}]`));

  // The atom `host` showing `part` of `parts` (null: shown as the link it is).
  function show(host, part, parts) {
    if (shown.get(host) === part && (!part || host.querySelector(`:scope > [${PART}="body"]`))) return;
    for (const node of host.querySelectorAll(`:scope > [${PART}]`)) node.remove();
    shown.set(host, part);
    if (!part) {
      host.removeAttribute(OPEN);
      return;
    }
    const button = document.createElement("span");
    button.setAttribute("data-doc-dev", "");
    button.setAttribute(PART, "link");
    button.setAttribute("contenteditable", "false");
    button.setAttribute("role", "button");
    button.setAttribute("aria-label", t("打开这篇笔记"));
    button.title = t("打开这篇笔记");
    button.innerHTML = svgOf(UI_ICONS.arrowsDiagonal);
    const body = document.createElement("div");
    body.setAttribute("data-doc-dev", "");
    body.setAttribute(PART, "body");
    body.setAttribute("contenteditable", "false");
    if (part.kind === "note") {
      // Laid out as a column's flow (the kit's flow.css: each block in Gallery's look, no outer margin at its top or bottom): no column of the page's.
      const content = document.createElement("div");
      content.className = "doc-column";
      content.setAttribute(FROM, part.from);
      content.append(embedFragment(document, part.html));
      for (const nested of content.querySelectorAll(`[${NESTED}]`)) {
        if (nested.matches(HOST)) show(nested, parts[nested.getAttribute(NESTED)] ?? null, parts);
      }
      body.append(content);
      drawn(content);
    } else {
      const line = document.createElement("div");
      line.setAttribute("data-ge-embed-note", "");
      line.textContent = (SAID[part.why] ?? SAID.unreadable)();
      body.append(line);
    }
    host.setAttribute(OPEN, "");
    // The button before the atom's words (the kit floats it right on the title's first line: a long title goes on under it), the
    // note's words after them.
    host.prepend(button);
    host.append(body);
  }

  // The kit's drawing of what a note shows (its formulas, its code), as the page's own is drawn: never the page's components (the
  // kit leaves the editor's own nodes alone).
  function drawn(content) {
    try {
      globalThis.DocMath?.render?.(content);
    } catch {}
    for (const code of content.querySelectorAll(".doc-code")) {
      try {
        globalThis.DocCode?.draw?.(code);
      } catch {}
    }
  }

  // Every embed of the page as what was answered of it; the ones not asked yet asked.
  function apply() {
    if (stopped) return;
    const wanted = new Set();
    for (const host of hosts()) {
      const inside = host.getAttribute("data-md-href") ?? "";
      if (!answers.has(inside)) {
        if (inside && inside.length <= ASKED_LONGEST) wanted.add(inside);
        continue;
      }
      const got = answers.get(inside);
      show(host, got ? got.parts[got.key] ?? null : null, got?.parts ?? {});
    }
    observer.takeRecords(); // the page's own changes above are no change of the page's
    if (wanted.size) void ask([...wanted]);
  }

  async function ask(insides, again = false) {
    if (!again) for (const inside of insides) answers.set(inside, undefined);
    const batches = [];
    let last = null;
    for (const inside of insides) {
      const part = `&wiki=${encodeURIComponent(inside)}`;
      if (!last || last.query.length + part.length > ASKED_URL || last.insides.length >= ASKED_MOST) batches.push(last = { query: `from=${encodeURIComponent(slug)}`, insides: [] });
      last.query += part;
      last.insides.push(inside);
    }
    for (const { query, insides: asked } of batches) {
      const answer = await fetch(workspaceAddress(`/__gallery/folder/embeds?${query}`), { cache: "no-store" }).then((response) => response.json(), () => null).catch(() => null);
      if (stopped) return;
      if (!answer?.ok) {
        for (const inside of asked) if (answers.get(inside) === undefined) answers.delete(inside); // asked again with the next change
        continue;
      }
      if (answer.obsidian !== true) return void stop();
      const parts = answer.parts && typeof answer.parts === "object" ? answer.parts : {};
      for (const inside of asked) {
        const key = answer.embeds?.[inside];
        answers.set(inside, typeof key === "string" && parts[key] ? { key, parts } : null);
      }
    }
    apply();
  }

  function stop() {
    stopped = true;
    observer.disconnect();
    for (const host of hosts()) show(host, null, {});
  }

  // The page changing (a block opened for editing built again, an undo, an embed typed or pasted): put in again once it rests.
  let scheduled = false;
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      apply();
    });
  });
  const start = () => {
    const main = document.querySelector("main");
    if (!main) return;
    observer.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-md-href"] });
    apply();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
  // A note shown changed, or a file of the folder came, went or was renamed: every embed asked again (what shows meanwhile stays).
  const again = () => {
    if (stopped) return;
    const insides = [...new Set(hosts().map((host) => host.getAttribute("data-md-href") ?? "").filter((inside) => inside && inside.length <= ASKED_LONGEST))];
    if (insides.length) void ask(insides, true);
  };
  addEventListener("doc-embeds-changed", again);
  addEventListener("doc-links-changed", again);
  // A press on a box's button or on a link of the note it shows: no caret, no selection of the page's moved, its block not opened
  // for editing (which would build its atom again under the pointer): its click follows it (folder-links.mjs followFolderLinks).
  // A press anywhere else in an opened box (its title, the note's words, the room round them) moves nothing either: the box is
  // read only, as Obsidian's reading view draws it, and no selection of the page's comes of it (the atom is one character to a
  // selection, editor.mjs: a press on the box selected all of it, unseen, the format bar under it, Ctrl+B writing `**![[…]]**`).
  // Its atom is selected, deleted, moved as any chip of the page's is, from beside it (a key, a drag across it, the block's grip).
  addEventListener("mousedown", (event) => {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    if (event.target.closest(`main [${PART}="link"], main [${FROM}] a[href], main [${FROM}] [data-md-href], main [${OPEN}]`)) event.preventDefault();
  }, true);
}
