import { t } from "../../../shared/i18n/index.mjs";
import { fileLink } from "../../../shared/page-address.mjs";
import { hostOf, select } from "../caret.mjs";
import { bareAddress } from "../clipboard/import/read.mjs";
import { can, ownHTML } from "../core.mjs";
import { FOLLOW, task } from "../frames.mjs";
import { addressOf, plainHref, typedHref } from "../links/address.mjs";
import { fileRows, findHeadings, findPages, headingRows, linkFor, lookingRows, matching, onFolderPage, pageRows, placeIn, readFiles, readHeadings, readPages, slowRows } from "../links/pages.mjs";
import { linkNode, markdownMention } from "../links/subpage.mjs";
import { pageChip } from "../links/views.mjs";
import { rangeAt, rangeOffsets } from "../marks.mjs";
import { ICONS, createMenu } from "../menu.mjs";
import { createTypedField, nothingAfter } from "../typed-field.mjs";
import { allows, pageProfile } from "../profile.mjs";
import { AT, isEmbed, isWiki, namesFile, namesHeading, namesPage, openerOf, readTyped } from "./wiki.mjs";

// The link menu (docs/editor.md, "Links"): "@" and "[[" open one menu, a mention of a page or a file. "@" or "＠" typed at the
// block's start, after a space, ( ) [ ], a character no Latin word or address has or a whole in the text (so "a@b" opens nothing,
// and as for "/" Chinese before it does), wherever the text takes links (a cell's does; a code block's and a title's do not) and
// not in inline code or a link; "[[" where "@" may stand (its second bracket typed: plain, 【【 of a Chinese input method or ［［ of
// full width), and in a vault's Markdown page "![[" (an embed: "!" right before the brackets). Only what is typed opens it: a plain
// "@" stays plain whatever is deleted after it. Over what is typed lies a pale field with 链接到页面或文件… in it (--ge-field,
// hugging the text: typed-field.mjs), the hint going with the first letter, an input method's too, where words follow the caret and
// where it would pass the block's edge (a narrow cell). It is drawn over the text, not in it: the block holds the characters typed
// and nothing else, so that an input method, offsets, undo and a commit know nothing of it, and it follows the page as what stands
// over blocks does (frames.mjs: a table laid out again in a frame of its own moves the "@"). Under it stand the pages
// (links/pages.mjs), at once and then as they are found, an address of one the first row; then, once words are typed, the folder's
// other files whose names match (a PDF, a picture, a CSV…: GET link-files, asked 120ms after the typing rests, the question before
// it given up), "还在找…" under them while the folder is still being looked through; both groups titled where both have rows.
// A page or a Markdown page that makes subpages (a local folder's Gallery document, a Markdown page outside a vault) has a last row
// 新建「…」 where words are typed that name no page whole: a page of them made where its 子页面 go, linked as one chosen is.
//
// "[[" reads more of what is typed: after "#" the headings of the page named before it (the one named whole, else the first row;
// none before it is this page: GET link-headings, kept for the menu's life), filtered by what follows; after "|" the words the
// link shows (an alias); "]]" (】】, ］］) ends it, as what is typed says: the page, file or heading named whole; in a vault a note
// not there yet (a wikilink Obsidian draws pale, the note made as it is clicked: folder-links.mjs); elsewhere the first row; with
// none the text stays.
//
// Enter or Tab with words typed takes the highlighted row (the first one found; 新建 only where the keys moved to it), ↑/↓ another,
// a click any: what the page writes for it in place of all of what is typed (the caret anywhere in it), one undo step back to it.
// Enter with nothing typed or no row found leaves the text and is an ordinary Enter, whatever row the pointer rests on (only the
// keys choose one then); in a vault "[[" with words typed writes them as "]]" would. A press elsewhere, Esc, the caret leaving what
// is typed, the workbench taking the focus or a space right after the opener do too: the text stays, and is any other text.
//
// What is written (docs/folders.md "Links, peeks and backlinks"): on a Gallery document a page block of a page, a heading's block
// after its address; with an alias, or for a file, a plain link. On a Markdown page outside a vault the same, a page block written
// [标题](路径)<!-- gallery:mention --> (a heading's 标题 > 章节, its slug after the path). These the page makes of the rows itself, at
// once. In a vault's Markdown page the folder says it, by the vault's app.json (GET link-for: a wikilink, an embed, a Markdown
// link; a page of another folder a relative link): asked as the row is chosen, the menu holding commits and taking no key until the
// answer comes, given up when the caret leaves meanwhile; with no answer (the server away) a page block or a plain link as outside
// a vault, a note not there yet or an embed none (the text stays). A picture's embed alone in its paragraph (read back as a picture block) is
// not written: said.
//
// "@" gives up by one rule: what was committed less what had been committed when something was last found comes to 2 (a first
// character finding nothing goes on, a second gives up, a typing slip after a hit does not); on a folder's page once the folder's
// files were asked of those words too. An input method's letters filter but are not committed yet and do not count, and a commit of
// two characters finding nothing gives up at once. What may become an address is no miss. "[[" never gives up. While it stands
// nothing is committed (editor.mjs blocked), so the file never holds half of it; the crash buffer can bring back plain words, as
// what a press elsewhere leaves.

export { AT };

// What a query may be on its way to, or have begun with, to be an address (or a workbench's hash): no miss.
const ADDRESSES = ["http://", "https://", "127.0.0.1", "localhost"];
const mayBeAddress = (text) => text.startsWith("#") || ADDRESSES.some((start) => start.startsWith(text) || text.startsWith(start));

// The list when it cannot be read: nothing to find.
const NO_LIST = { pages: [], links: new Map() };
// How long "@" waits to read its list again while a folder is still being read (its "还在读" row, ms), and how many times at most.
const SLOW_AGAIN = 1200;
const SLOW_TRIES = 10;
// How long the typing rests before the folder's files are asked (ms); how long a question of them waits before it is asked again
// while the folder is still looked through, and how many times; how long "@" waits for them before giving up all the same.
const FILES_AFTER = 120;
const FILES_AGAIN = 800;
const FILES_TRIES = 8;
const FILES_WAIT = 600;

/** The page `text` is an address of in `list` (pages.mjs placeIn), as a link card reads what is typed. */
const placeOf = (list, text) => placeIn(list, text.startsWith("#") ? text : typedHref(text) ?? text);

// Whether this page is a vault's Markdown page (its profile's dialect: src/shared/profiles.mjs): its links are the vault's.
const inVault = () => pageProfile()?.dialect === "obsidian";
// Whether `host` is a table's cell's text (or in one): a vault's alias written there with its bar escaped (link-for's cell).
const inCell = (host) => {
  for (let node = host; node; node = node.parentElement) if (/^T[DH]$/.test(node.tagName)) return true;
  return false;
};
// Whether it is a Markdown page (a page block written [标题](路径)<!-- gallery:mention -->).
const onMarkdown = () => pageProfile()?.name === "markdown";

/**
 * composing(): whether an input method is composing (editor.mjs). page(): this page, as readPages takes it. recordText(host) and
 * recordStep(host, before): undoable changes of a block's text (history.mjs). over(): it closed, before what is chosen goes in
 * (typing/spaces.mjs settles a "＠" or 【 after both). say(text, kind): a toast (notices.mjs). subpage(title): a Gallery document's
 * new page under it (editor.mjs newSubpage: the page as the list holds one), null where it makes none; note(title): a Markdown page's
 * new note under it (newNote: { title, ref }), null where it makes none.
 */
export function createAtMenu({ composing, page, recordText, recordStep, over = () => {}, say = () => {}, subpage = null, note = null }) {
  const menu = createMenu();
  const typedField = createTypedField("ge-at", "at field"); // the field over what is typed (typed-field.mjs)
  // { host, at: where the opener is (a character offset), after: how much of the block's text follows what is typed, hit: what had
  // been committed when something was last found, list, opener, wiki, embed, files, asking, headings, askingHeads }
  let opened = null;
  // A choice on its way (the folder asked how to write it, a page being made): { state, controller }. Commits wait, keys go nowhere.
  let pending = null;

  const caretOffset = (host) => {
    const selection = getSelection();
    return selection.rangeCount && selection.isCollapsed && host.contains(selection.anchorNode) ? rangeOffsets(host, selection.getRangeAt(0))[1] : null;
  };

  // How long the block's text is, in the offsets of marks.mjs.
  const lengthOf = (host) => {
    const all = document.createRange();
    all.selectNodeContents(host);
    return rangeOffsets(host, all)[1];
  };

  // Where what is typed ends.
  const endOf = (state) => lengthOf(state.host) - state.after;

  // The opener and what follows it, as a range of the block, or null when it is not there any more: up to the caret, or with `whole`
  // all of it, the caret anywhere in it.
  function typedRange(state, whole = false) {
    const caret = caretOffset(state.host);
    if (caret === null || caret <= state.at + state.opener.length - 1) return null;
    const range = rangeAt(state.host, [state.at, whole ? Math.max(caret, endOf(state)) : caret]);
    return range.toString().startsWith(state.opener) ? range : null;
  }

  // Whether something may start with "@" or "[[" at character `at` of the block.
  function startsHere(host, at) {
    if (at === 0) return true;
    const before = rangeAt(host, [at - 1, at]);
    return Boolean(before.cloneContents().querySelector("[data-ge-atom]")) || /^$|[\s()[\]]|[^\x00-\x7f]/.test(before.toString());
  }

  const clear = () => typedField.clear();

  // The field over what is typed, the hint after a lone opener where it stays within the block; a box for each line it runs over.
  // Returns the boxes, or null. Looked at again with nothing moved, it writes nothing: in a detail card it stands among what the
  // page's mutations are read from (frames.mjs).
  function paint() {
    const typed = opened && typedRange(opened, true);
    if (!typed) {
      clear();
      return null;
    }
    const hint = typed.toString().length === opened.opener.length && !composing() && nothingAfter(opened.host, typed);
    return typedField.paint(typed, opened.host, hint ? t("链接到页面或文件…") : null);
  }

  // The field and the rows stand on what is typed again, the page having moved under them.
  function follow() {
    const was = typedField.drawn;
    const rects = opened ? paint() : null;
    if (rects?.length && typedField.drawn !== was) menu.follow(anchorOf(rects));
  }

  const field = task("at field", {
    run() {
      if (!opened) return false;
      follow();
      return FOLLOW;
    },
    fail: clear,
  });

  // The question of the folder's files a state has on its way, let go.
  function stopFiles(state) {
    clearTimeout(state.asking?.timer);
    state.asking?.controller.abort();
    state.asking = null;
    clearTimeout(state.again);
  }
  // All a state asks of the folder, let go.
  function letGo(state) {
    stopFiles(state);
    clearTimeout(state.waitFiles);
    state.askingHeads?.abort();
    state.askingHeads = null;
  }

  function finish() {
    const state = opened;
    opened = null;
    if (state && pending?.state !== state) letGo(state);
    clear();
    field.wake();
    over(); // closed, before what is chosen goes in (typing/spaces.mjs settles a "＠" after both)
  }

  // A choice on its way given up (the caret left, Esc, the page closing): its text stays.
  function abandon() {
    if (!pending) return;
    const { state, controller } = pending;
    pending = null;
    controller?.abort();
    letGo(state);
    over();
  }

  // Closes it, whatever is typed staying as it is (the menu's own onClose: finish).
  const close = () => {
    abandon();
    if (menu.isOpen) menu.close();
    else if (opened) finish();
  };

  // The documents of what is typed: an address's page first, then what the search finds.
  function found(state, query) {
    const hits = findPages(state.list.pages, query);
    const place = query ? placeOf(state.list, query) : null;
    return place ? [place, ...hits.filter(({ slug }) => slug !== place.slug)] : hits;
  }

  // The files of what is typed: the folder's answer to these words; while another is on its way, the last answer's that match them
  // still (what is typed narrowed); none before any.
  function filesOf(state, query) {
    const files = state.files;
    if (!files || !query) return [];
    if (files.query === query) return files.files;
    return query.toLowerCase().startsWith(files.query.toLowerCase()) ? matching(files.files, query, (file) => file.name, files.files.length) : [];
  }

  // Asks the folder's files of `query` (readFiles), FILES_AFTER after the typing rests or `now`; again while the folder is still
  // looked through. Each answer refreshes the rows (and "@"'s rule of giving up, which waited for it).
  function askFiles(state, query, now = false) {
    if (!onFolderPage() || !query) {
      stopFiles(state);
      return;
    }
    // Answered (asked again while the folder is looked through by its own timer alone, `now`).
    if (state.files?.query === query && !(now && state.files.pending)) return;
    if (state.asking?.query === query) {
      if (now && state.asking.waiting) {
        clearTimeout(state.asking.timer);
        state.asking.ask();
      }
      return;
    }
    stopFiles(state);
    const controller = new AbortController();
    const asking = { query, controller, waiting: true, timer: 0 };
    asking.ask = () => {
      asking.waiting = false;
      readFiles(page(), query, { signal: controller.signal }).then((answer) => {
        if (opened !== state || state.asking !== asking) return;
        state.asking = null;
        const tries = state.files?.query === query ? state.files.tries + 1 : 0;
        state.files = { query, files: answer?.files ?? [], pending: Boolean(answer?.pending) && tries < FILES_TRIES, tries };
        refresh(true);
        if (state.files.pending) state.again = setTimeout(() => { if (opened === state && currentQuery(state) === query) askFiles(state, query, true); }, FILES_AGAIN);
      });
    };
    asking.timer = setTimeout(asking.ask, now ? 0 : FILES_AFTER);
    state.asking = asking;
  }

  // The headings of document `slug` (readHeadings), asked once for the menu's life; refreshed when they come.
  function askHeadings(state, slug) {
    if (state.headings.has(slug) || state.askingHeads?.slug === slug) return;
    state.askingHeads?.abort();
    const controller = new AbortController();
    controller.slug = slug;
    state.askingHeads = controller;
    readHeadings(page(), slug, controller.signal).then((headings) => {
      if (opened !== state || state.askingHeads !== controller) return;
      state.askingHeads = null;
      state.headings.set(slug, headings ?? []);
      refresh(false);
    });
  }

  // What is typed after the opener up to the caret, read (wiki.mjs readTyped); null when it is not there.
  function readNow(state) {
    const typed = typedRange(state);
    if (!typed) return null;
    const written = typed.toString().slice(state.opener.length).replace(/\u00a0/g, " ");
    return { written, ...readTyped(written, state.wiki) };
  }
  // What the search reads of `words`: an input method's letters without its apostrophes and spaces, else its words trimmed.
  const queryOf = (words) => (composing() ? words.replace(/['\s]/g, "") : words.trim());
  const currentQuery = (state) => {
    const read = readNow(state);
    return read ? queryOf(read.target) : null;
  };

  // The page a heading is looked for in ("[[x#"): the one named whole, else the first row found; with no name, this page.
  function headingPage(state, target) {
    const pages = state.list?.pages ?? [];
    const words = target.trim();
    if (!words) return pages.find(({ slug }) => slug === page()?.slug) ?? null;
    return pages.find((each) => namesPage(each, words)) ?? found(state, words)[0] ?? null;
  }

  // Where the rows stand, by the field's boxes: under its last line, at the opener.
  const anchorOf = (rects) => ({ left: rects[0].left - 4, top: rects.at(-1).top, bottom: rects.at(-1).bottom });

  // The rows of what is typed (`read`): { items, found (rows of pages, files or headings found), first (one to highlight) }.
  function rowsOf(state, read) {
    const query = queryOf(read.target);
    const alias = read.alias?.trim() || null;
    if (state.wiki && read.heading !== null) {
      const target = state.list ? headingPage(state, read.target) : null;
      if (!target) return { items: [], found: 0 };
      const listed = state.headings.get(target.slug);
      if (listed === undefined) {
        askHeadings(state, target.slug);
        return { items: [{ title: target.title }, ...lookingRows(true)], found: 0 };
      }
      const hits = findHeadings(listed, queryOf(read.heading));
      const rows = headingRows(hits, null, (heading) => pick(state, { page: target, section: heading, alias, embedded: state.embedded }));
      return { items: [{ title: target.title }, ...rows], found: hits.length };
    }
    const docs = state.list ? found(state, query) : [];
    askFiles(state, query);
    const files = filesOf(state, query).filter((file) => !docs.some((doc) => doc.slug && doc.slug === file.slug));
    const docRows = pageRows(docs, (chosen) => pick(state, { page: chosen, section: chosen.block ? { block: chosen.block } : null, alias, embedded: state.embedded }));
    const fileRowsNow = fileRows(files, (file) => pick(state, { attachment: file, alias, embedded: state.embedded }));
    const both = docRows.length > 0 && fileRowsNow.length > 0;
    const items = [...(both ? [{ title: t("页面") }] : []), ...docRows, ...(both ? [{ title: t("文件") }] : []), ...fileRowsNow];
    // The folder still looked through (its answer's `pending`: the server answered without all of it): said under them, grey.
    items.push(...lookingRows(Boolean(query) && state.files?.query === query && state.files.pending));
    // 新建「…」: words that name no page whole, on a page that makes subpages (none in a vault: its note is made as its link is clicked).
    const maker = !inVault() && (subpage || note);
    if (maker && query && !composing() && !mayBeAddress(query.toLowerCase()) && !(state.list?.pages ?? []).some((each) => namesPage(each, query))) {
      items.push({ label: t("新建「{0}」", read.target.trim()), icon: ICONS.plus, long: true, run: () => make(state, read.target.trim(), alias) });
    }
    return { items, found: docRows.length + fileRowsNow.length };
  }

  // The field and rows follow what is typed; `counts`: it changed by the reader's typing (or the folder's files came), which the rule
  // of giving up goes by.
  function refresh(counts) {
    const state = opened;
    if (!state) return;
    const read = readNow(state);
    if (!read) return close();
    if (/^\s/.test(read.written)) return close(); // a space right after it is no search
    if (state.wiki && read.closed && !composing()) return void end(state, read);
    const query = queryOf(read.target);
    const { items, found: hits } = state.list ? rowsOf(state, read) : { items: [], found: 0 };
    if (!state.wiki && state.list && !composing()) {
      const count = [...query].length;
      if (hits > 0 || mayBeAddress(query.toLowerCase())) state.hit = count;
      else if (counts && count - state.hit >= 2) {
        // The folder's files of these words not asked yet: asked now, and the rule waits for them (FILES_WAIT at most).
        if (!(onFolderPage() && query && state.files?.query !== query)) return close();
        askFiles(state, query, true);
        clearTimeout(state.waitFiles);
        state.waitFiles = setTimeout(() => {
          if (opened !== state || state.files?.query === query || currentQuery(state) !== query) return;
          state.files = { query, files: [], pending: false, tries: 0 };
          refresh(true);
        }, FILES_WAIT);
      }
    }
    const rects = paint();
    if (!state.list || !rects?.length) return;
    // A folder still being read (4b: the server answers without it) said under the rows, grey; the list read again meanwhile (typed()).
    const all = [...items, ...slowRows(state.list)];
    // The first row found highlighted, which Enter takes, once words are typed ("[["'s "#" and "|" being words too); 新建 never by itself.
    const first = hits > 0 && (state.wiki ? read.written.trim() !== "" : Boolean(query));
    if (menu.isOpen) menu.update(all, anchorOf(rects), { first });
    else menu.open(all, anchorOf(rects), { label: t("链接到页面或文件"), empty: t("没有结果"), width: 240, gap: 8, highlight: first, onClose: finish });
  }

  // ---------- what goes in ----------

  // What is typed goes, then: `node` in its place (all of it, the caret anywhere in it), the caret after it, one undo step. False when
  // it is not there any more, or there is no node.
  function put(state, node) {
    const typed = node && state.host.isConnected ? typedRange(state, true) : null;
    if (!typed) return false;
    const before = ownHTML(state.host);
    typed.deleteContents();
    typed.insertNode(node);
    const after = document.createRange();
    after.setStartAfter(node);
    after.collapse(true);
    select(after);
    recordStep(state.host, before);
    return true;
  }

  // What the page writes of `want` itself (not in a vault, or the folder not answering): a page's page block (a heading's block or
  // slug after its address; on a Markdown page its words 标题 > 章节), a plain link with an alias, a file's plain link; null for a
  // note not there.
  function madeHere(want) {
    const own = page()?.slug ?? null;
    if (want.page) {
      const fragment = want.section?.block ?? want.section?.anchor ?? null;
      const place = { ...want.page, block: fragment };
      if (want.alias) {
        const link = document.createElement("a");
        link.setAttribute("href", plainHref(fileLink(place, own), onMarkdown()));
        link.textContent = want.alias;
        return link;
      }
      const markdown = onMarkdown();
      const title = markdown && fragment && want.section?.text ? `${want.page.title} > ${want.section.text}` : want.page.title;
      // A Markdown page's words with a ">" (a heading's 标题 > 章节): its source escaped whole, which the writer takes (subpage.mjs).
      return markdown && title.includes(">") ? markdownMention(document, fileLink(place, own), title) : pageChip({ ...place, title });
    }
    if (want.attachment) return linkNode(document, { link: { href: plainHref(want.attachment.href, onMarkdown()), words: want.alias || want.attachment.name } });
    return null;
  }

  // Whether what is typed stands alone in its block (nothing else of it: no words, no chip, no picture).
  function alone(state) {
    const typed = typedRange(state, true);
    if (!typed) return false;
    const rest = document.createRange();
    rest.selectNodeContents(state.host);
    const held = rest.cloneContents();
    return held.textContent.replace(typed.toString(), "").trim() === "" && !held.querySelector("[data-ge-atom]");
  }

  /**
   * The row chosen, or what "]]" named (`want`: { page | attachment (a file) | name, section (a heading), alias, embedded }), goes in: made here, or in a vault asked
   * of the folder first (the menu holding commits meanwhile, given up when the caret leaves).
   */
  async function pick(state, want) {
    if (pending && pending.state !== state) return;
    if (want.embedded && want.attachment?.kind === "picture" && alone(state)) {
      abandon();
      return say(t("单独一段的图片嵌入暂时写不进文件"));
    }
    if (!inVault() || !onFolderPage()) {
      pending = null;
      put(state, madeHere(want));
      over();
      return;
    }
    const controller = new AbortController();
    pending = { state, controller };
    const section = want.section ? want.section.anchor ?? want.section.block ?? want.section.text ?? null : null;
    const answer = await linkFor(page(), { to: want.page?.slug ?? null, path: want.attachment?.path ?? null, name: want.name ?? null, section, alias: want.alias, embedded: want.embedded, inCell: inCell(state.host) }, controller.signal);
    if (pending?.controller !== controller) return; // given up meanwhile
    pending = null;
    // No answer (the server away, or it refused): what the page makes itself, as outside a vault; an embed none (no link in its place).
    const node = (answer && linkNode(document, answer, { page: want.page ?? null })) ?? (want.embedded ? null : madeHere(want));
    put(state, node);
    over();
  }

  // 新建「title」: a page made where this page's subpages go (a Gallery document's subpage, a Markdown page's note), linked as a page
  // chosen is, `alias` its words where given. The menu holds commits while it is made; what fails is said, the text staying.
  async function make(state, title, alias) {
    const controller = new AbortController();
    pending = { state, controller };
    let node = null;
    let made = null;
    try {
      if (subpage) {
        made = await subpage(title);
        node = alias ? linkNode(document, { link: { href: fileLink(made, page()?.slug ?? null), words: alias } }) : pageChip({ ...made, block: null });
      } else {
        made = await note(title);
        const href = made.ref?.href;
        node = typeof href === "string" && href ? linkNode(document, alias ? { link: { href, words: alias } } : { mention: { href, words: made.title } }) : linkNode(document, { wiki: { inside: made.ref?.wiki }, atom: made.ref?.atom });
      }
    } catch (error) {
      if (pending?.controller === controller) abandon();
      return say(error.message, "error");
    }
    if (pending?.controller === controller) {
      pending = null;
      put(state, node);
      over();
    }
    say(t("已新建子页面：{0}", made.title ?? title));
  }

  // "]]" typed (or Enter in a vault with no row): what is typed names what it links to (above), the menu closed first.
  async function end(state, read) {
    if (menu.isOpen) menu.close();
    else if (opened === state) finish();
    const target = read.target.trim();
    const alias = read.alias?.trim() || null;
    const heading = read.heading?.trim() || null;
    if (!target && read.heading === null) return; // "[[]]": the text stays
    const controller = new AbortController();
    pending = { state, controller };
    const own = page();
    const pages = state.list?.pages ?? [];
    const named = target ? pages.find((each) => namesPage(each, target)) ?? null : pages.find(({ slug }) => slug === own?.slug) ?? null;
    let file = null;
    if (!named && target && onFolderPage()) {
      const files = state.files?.query === target ? state.files : await readFiles(own, target, { signal: controller.signal });
      if (pending?.controller !== controller) return;
      file = (files?.files ?? []).find((each) => namesFile(each, target)) ?? null;
    }
    let section = null;
    if (named && heading) {
      const listed = state.headings.get(named.slug) ?? await readHeadings(own, named.slug, controller.signal);
      if (pending?.controller !== controller) return;
      section = (listed ?? []).find((each) => namesHeading(each, heading)) ?? { text: heading };
    }
    pending = null;
    if (named || file) return pick(state, { page: named, attachment: file, section, alias, embedded: state.embedded });
    if (inVault()) return pick(state, { name: target, section: heading ? { text: heading } : null, alias, embedded: state.embedded });
    // Not in a vault: the first row found, else the text stays.
    const first = target ? found(state, queryOf(target))[0] ?? null : null;
    if (first) return pick(state, { page: first, section: null, alias, embedded: false });
    over();
  }

  return {
    /** `data` typed in `host`, `before` the caret: the menu opens when it ends with "@" or "[[" that may start one. Returns whether it opened. */
    typed(host, before, data) {
      // None on a page with no page blocks (its profile's `mentions`).
      if (opened || pending || !allows("mentions") || !can(host, "links")) return false;
      const opener = openerOf(before, data, { embeds: inVault() });
      if (!opener) return false;
      const caret = caretOffset(host);
      if (caret === null || caret < opener.length || !startsHere(host, caret - opener.length)) return false;
      const { anchorNode } = getSelection();
      const inside = (anchorNode.nodeType === 1 ? anchorNode : anchorNode.parentElement).closest("code, a");
      if (inside && host.contains(inside)) return false;
      const state = { host, at: caret - opener.length, after: lengthOf(host) - caret, hit: 0, list: null, opener, wiki: isWiki(opener), embedded: isEmbed(opener), files: null, asking: null, headings: new Map(), askingHeads: null };
      opened = state;
      paint();
      field.wake();
      readPages(page()).then((list) => {
        state.list = list ?? NO_LIST;
        if (opened === state) refresh(true);
        // A folder the server did not wait for (its "还在读" row): the list read again while the menu stands, a few times at most.
        const again = (tries) => {
          if (opened !== state || !state.list?.slow?.length || tries <= 0) return;
          setTimeout(() => {
            if (opened !== state) return;
            readPages(page()).then((next) => {
              if (opened !== state || !next) return;
              state.list = next;
              refresh(false);
              again(tries - 1);
            });
          }, SLOW_AGAIN);
        };
        again(SLOW_TRIES);
      });
      return true;
    },
    /** The reader typed in the block (an input method's letters too). */
    update() {
      if (!opened) return;
      if (!opened.host.isConnected) return close();
      refresh(true);
    },
    /** The selection moved: out of what is typed it closes (a choice on its way given up), within it the rows follow the caret. */
    moved() {
      const state = opened ?? pending?.state;
      if (!state) return;
      const caret = state.host.isConnected ? caretOffset(state.host) : null;
      const end = state.host.isConnected ? endOf(state) : 0;
      if (caret === null || caret <= state.at || caret > end) close();
      else if (opened && caret !== end) refresh(false);
    },
    /** The page moved under it, or the hint is to go: the field is drawn again, the rows follow. */
    follow,
    close,
    /**
     * Keys while it stands, in its block: true when handled. Enter or Tab with nothing to take, or nothing typed and no row the
     * keys moved to, leaves the text and goes on as itself (in a vault, "[[" with words typed is written as "]]" writes it). While
     * a choice is on its way, every key is its: none goes into the text (Esc gives the choice up).
     */
    key(event) {
      if (pending && !opened) {
        if (event.key === "Escape") close();
        if (!["Shift", "Control", "Alt", "Meta"].includes(event.key)) event.preventDefault();
        return true;
      }
      if (!opened || hostOf(event) !== opened.host || event.isComposing || event.keyCode === 229) return false;
      if (menu.isOpen && menu.arrow(event)) {
        event.preventDefault();
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        const nothingTyped = typedRange(opened, true)?.toString().length === opened.opener.length;
        if (menu.isOpen && menu.hasChoice && !(nothingTyped && menu.pointed)) {
          menu.choose();
          event.preventDefault();
          return true;
        }
        const read = opened.wiki && inVault() && !nothingTyped ? readNow(opened) : null;
        if (read && (read.target.trim() || read.heading !== null)) {
          event.preventDefault();
          end(opened, { ...read, closed: true });
          return true;
        }
        close();
        return false;
      }
      if (event.key !== "Escape") return false;
      close();
      event.preventDefault();
      return true;
    },
    /**
     * A paste while it stands, three ways: the address of a page or a block is a page block in place of the "@…" (true: it is
     * done); a web address goes in by the ordinary paste in place of the "@…", with its views; anything else by the ordinary paste
     * after it, the "@…" plain text. While a choice is on its way a paste does nothing.
     */
    paste(event) {
      if (pending && !opened) {
        event.preventDefault();
        return true;
      }
      const state = opened;
      if (!state) return false;
      close();
      if (hostOf(event) !== state.host) return false;
      const data = event.clipboardData;
      const text = (data?.getData("text/plain") ?? "").trim();
      const chosen = text && state.list ? placeOf(state.list, text) : null;
      if (chosen) {
        event.preventDefault();
        put(state, pageChip(chosen));
        return true;
      }
      const typed = data && (bareAddress(data) ?? addressOf(text)) ? typedRange(state, true) : null;
      if (typed) {
        typed.deleteContents();
        recordText(state.host);
        select(typed);
      }
      return false;
    },
    /** The block it stands in (or a choice on its way does), or null. */
    get host() { return opened?.host ?? pending?.state.host ?? null; },
    contains: (node) => menu.contains(node),
    /** What to keep in the top layer when a dialog opens. */
    get nodes() { return [...menu.nodes, ...typedField.nodes]; },
  };
}
