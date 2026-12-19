import { t } from "../../../shared/i18n/index.mjs";
import { compactOf } from "../../../shared/json-tree.mjs";
import { ANSWER_MOST, BATCH_CHARS, BATCH_ITEMS, KINDS, MESSAGES_MOST, READ_MOST, SHOW_MOST, cutAt, dialogueOf, guessKind, markdownPart, roleKind } from "../../../shared/long-text.mjs";
import { ICONS } from "./icons.mjs";
import { countSaid } from "./model.mjs";
import { el } from "./tree.mjs";

// The reading panel of a JSONL's long words (docs/folders.md
// "Reading long words"): a string too long for a cell or a tree's line, or an array of { role, content } messages, opened in a
// card over the page and shown as plain words, as code, as Markdown, or (messages) as a dialogue. The reader chooses with
// the card's switch; where it starts is a guess (shared/long-text.mjs guessKind). The words are the file's own and stay so:
// 复制原文 copies them whole, 修改 hands back to where they are edited (the panel itself writes nothing); 复制原始记录 (A7, where the page
// gives the record: ./raw.mjs) the whole record they are of, its line as the file holds it.
//
// What is drawn of a record's words is drawn as TEXT, always: a string is set as a text node's data (textContent), never read
// as markup, in the plain view and the code view and in every message and its role. The one place markup comes in is the
// Markdown view, and what comes in is not taken as it is: the server makes safe HTML of the words (src/formats/markdown/
// snippet.mjs, in a worker ended after a few seconds), and the page, which does not trust even that, reads it in an inert
// document (DOMParser: no script runs, no picture loads there) and builds its own elements from what it knows of (ELEMENTS,
// links of three schemes, pictures of two, the few attributes below), never the markup's own element or attribute. Nothing
// is ever assigned to innerHTML from a record.

// ---------- the Markdown the server sent, rebuilt from what the page allows ----------
const ELEMENTS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "em", "strong", "s", "a", "br", "hr", "table", "thead", "tbody", "tr", "th", "td", "img", "sup", "sub"]);
const RENAMED = { b: "strong", i: "em", del: "s", strike: "s", kbd: "code" };
// What goes with all it holds (its words are code or markup, never words to read); any other element not listed is taken
// away and what it holds kept.
const DROPPED = new Set(["script", "style", "iframe", "frame", "frameset", "object", "embed", "applet", "form", "input", "button", "select", "textarea", "option", "base", "meta", "link", "title", "head", "template", "noscript", "noembed", "noframes", "svg", "math", "canvas", "audio", "video", "source", "track", "portal", "dialog", "xmp", "plaintext", "param", "slot", "datalist", "map", "area"]);
const CONTROLS = new RegExp("[" + String.fromCharCode(0) + "-" + String.fromCharCode(31) + String.fromCharCode(127) + "]");
const DEEPEST = 60;
const NODES_MOST = 50_000;

/** Whether address `value` is one a link of the reading panel may have: http, https or mailto, no control character in it. */
export const linkAddress = (value) => {
  const address = String(value ?? "").trim();
  return address && address.length <= 4000 && !CONTROLS.test(address) && /^(?:https?:\/\/|mailto:)/i.test(address) ? address : null;
};
/** Whether address `value` is one a picture may have: http or https (the page's own policy decides whether the web's pictures load). */
export const pictureAddress = (value) => {
  const address = String(value ?? "").trim();
  return address && address.length <= 4000 && !CONTROLS.test(address) && /^https?:\/\//i.test(address) ? address : null;
};

/**
 * Markup `html` (the server's) as a fragment of the page's own elements: { fragment, whole (false: it was cut short, too many
 * nodes) }. The markup is read in an inert document; of it only text, the elements of ELEMENTS (and what RENAMED turns into
 * them) and, of their attributes, a link's href (http, https, mailto), a picture's src (http, https) and alt, an ordered list's
 * start are taken, each element made here with createElement. A link opens in another tab (rel noopener noreferrer), a
 * picture is fetched with no referrer.
 */
export function adopt(html) {
  const inert = new DOMParser().parseFromString(`<!doctype html><body>${String(html ?? "")}`, "text/html");
  const fragment = document.createDocumentFragment();
  let nodes = 0;
  let whole = true;
  const walk = (from, into, depth) => {
    for (const child of from.childNodes) {
      if (nodes > NODES_MOST || depth > DEEPEST) {
        whole = false;
        return;
      }
      if (child.nodeType === 3) {
        nodes++;
        into.append(document.createTextNode(child.data));
        continue;
      }
      if (child.nodeType !== 1) continue;
      const name = RENAMED[child.localName] ?? child.localName;
      if (DROPPED.has(child.localName) || (child.namespaceURI && !child.namespaceURI.endsWith("/xhtml"))) continue;
      if (!ELEMENTS.has(name)) {
        walk(child, into, depth + 1);
        continue;
      }
      nodes++;
      let node;
      if (name === "img") {
        const address = pictureAddress(child.getAttribute("src"));
        const alt = String(child.getAttribute("alt") ?? "").slice(0, 500);
        if (!address) {
          if (alt) into.append(document.createTextNode(alt));
          continue;
        }
        // (as attributes, set before the address: the picture is asked for with them, and they show where the element is read)
        node = document.createElement("img");
        node.setAttribute("alt", alt);
        node.setAttribute("referrerpolicy", "no-referrer");
        node.setAttribute("loading", "lazy");
        node.setAttribute("decoding", "async");
        node.setAttribute("src", address);
      } else {
        node = document.createElement(name);
        if (name === "a") {
          const address = linkAddress(child.getAttribute("href"));
          if (address) {
            node.setAttribute("href", address);
            node.setAttribute("target", "_blank");
            node.setAttribute("rel", "noopener noreferrer");
          }
        } else if (name === "ol") {
          const start = Number(child.getAttribute("start"));
          if (Number.isInteger(start) && start > 1 && start < 1_000_000) node.setAttribute("start", String(start));
        }
        if (name !== "br" && name !== "hr") walk(child, node, depth + 1);
      }
      into.append(node);
    }
  };
  walk(inert.body, fragment, 0);
  return { fragment, whole };
}

// ---------- the panel ----------
const LABELS = () => ({ auto: t("自动"), text: t("文本"), code: t("代码"), markdown: "Markdown" });
const ROLE_SHOWN = 40;

/**
 * The panel: `createReader({ base, slug, token, onClose })` -> { open(spec), close(), isOpen }. `spec`: { title, node (a
 * string's or a dialogue's tree value), edit (called by 修改 once the panel is shut; none: no 修改), record (called by 复制原始记录;
 * none: no such button) }.
 */
export function createReader({ base, slug, token, onClose = () => {} }) {
  let current = null;

  // The texts as safe HTML by the server, its answer of `most` bytes at most: an array of { html } | { error }, or null (the server did not answer).
  async function render(texts, most, signal) {
    try {
      const response = await fetch(`${base}/__gallery/folder/long-text`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gallery-Token": token },
        body: JSON.stringify({ slug, texts, most }),
        signal,
      });
      const answer = await response.json();
      return answer?.ok && Array.isArray(answer.results) && answer.results.length === texts.length ? answer.results : null;
    } catch {
      return null;
    }
  }

  async function copy(words, button, label = null) {
    let done = false;
    try {
      await navigator.clipboard.writeText(words);
      done = true;
    } catch {
      // A page that may not use the clipboard's API (a frame without the permission): the old way, from a field made for it.
      const field = document.createElement("textarea");
      field.value = words;
      field.setAttribute("readonly", "");
      field.style.cssText = "position: fixed; left: -9999px; top: 0; opacity: 0;";
      document.body.append(field);
      field.select();
      try {
        done = document.execCommand("copy");
      } catch {}
      field.remove();
    }
    if (!done) return;
    const text = label?.textContent;
    button.dataset.copied = "";
    button.title = t("已复制");
    if (label) label.textContent = t("已复制");
    setTimeout(() => {
      delete button.dataset.copied;
      button.title = t("复制原文");
      if (label && text !== undefined) label.textContent = text;
    }, 1500);
  }

  function close() {
    if (!current) return;
    const { back, abort, listen } = current;
    current = null;
    abort.abort();
    removeEventListener("keydown", listen, true);
    back.remove();
    onClose();
  }

  function open({ title, node, edit = null, record = null }) {
    close();
    const messages = node?.[0] === "a" ? dialogueOf(node) : null;
    const words = node?.[0] === "s" ? node[1] : null;
    if (words === null && !messages) return;
    const original = words ?? compactOf(node);
    let kind = words !== null ? guessKind(words) : "auto";
    const options = words !== null ? KINDS : ["auto", ...KINDS];
    const abort = new AbortController();
    // `fetches`: the requests of the view drawn now; `guesses`: the way each message of a dialogue reads (guessed once for the panel).
    const state = { generation: 0, fetches: new AbortController(), guesses: new Map() };

    const back = el("div", "dv-reader-back");
    const panel = el("div", "dv-reader");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", title);
    panel.tabIndex = -1;
    const head = el("div", "dv-reader-head");
    const heading = el("span", "dv-reader-title", title);
    heading.title = title;
    const sub = el("span", "dv-reader-sub", messages ? t("{0} 条消息", countSaid(messages.length)) : t("{0} 个字符", countSaid(words.length)));
    const titles = el("div", "dv-reader-titles");
    titles.append(heading, sub);
    const seg = el("div", "dv-seg");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", t("显示方式"));
    const labels = LABELS();
    const buttons = new Map();
    for (const option of options) {
      const button = el("button", "dv-seg-b", labels[option]);
      button.type = "button";
      button.dataset.kind = option;
      button.addEventListener("click", () => {
        if (kind === option) return;
        kind = option;
        mark();
        draw();
      });
      buttons.set(option, button);
      seg.append(button);
    }
    const mark = () => {
      for (const [option, button] of buttons) button.setAttribute("aria-pressed", String(option === kind));
    };
    const copyButton = el("button", "dv-tool dv-reader-copy");
    copyButton.type = "button";
    copyButton.title = t("复制原文");
    copyButton.insertAdjacentHTML("afterbegin", ICONS.copy);
    const copyLabel = el("span", "", t("复制原文"));
    copyButton.append(copyLabel);
    copyButton.addEventListener("click", () => copy(original, copyButton, copyLabel));
    head.append(titles, seg, copyButton);
    // 复制原始记录 (A7, ./raw.mjs): the whole record the value is of, as the file holds it (its line), where the page gave one.
    if (record) {
      const recordButton = el("button", "dv-tool dv-reader-record", t("复制原始记录"));
      recordButton.type = "button";
      recordButton.title = t("复制这一行在文件里的原文");
      recordButton.addEventListener("click", () => record());
      head.append(recordButton);
    }
    if (edit) {
      const editButton = el("button", "dv-tool dv-reader-edit", t("修改"));
      editButton.type = "button";
      editButton.addEventListener("click", () => {
        close();
        edit();
      });
      head.append(editButton);
    }
    const shut = el("button", "dv-tool icon dv-reader-close");
    shut.type = "button";
    shut.title = t("关闭");
    shut.setAttribute("aria-label", t("关闭"));
    shut.insertAdjacentHTML("afterbegin", ICONS.close);
    shut.addEventListener("click", close);
    head.append(shut);
    const body = el("div", "dv-reader-body");
    const notes = el("div", "dv-reader-notes");
    panel.append(head, body, notes);
    back.append(panel);

    // A press on the dimmed page outside the panel shuts it; Esc shuts it before anything else on the page hears it.
    back.addEventListener("mousedown", (event) => {
      if (event.target === back) close();
    });
    const listen = (event) => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    addEventListener("keydown", listen, true);
    // A link of the Markdown view opens in a tab of its own (never in this page), whatever the element says.
    body.addEventListener("click", (event) => {
      const link = event.target.closest?.("a");
      if (!link) return;
      event.preventDefault();
      const address = linkAddress(link.getAttribute("href"));
      if (address) window.open(address, "_blank", "noopener,noreferrer");
    });

    const say = (words, tone = "") => {
      const line = el("div", `dv-reader-note${tone ? ` ${tone}` : ""}`, words);
      notes.append(line);
      return line;
    };

    // ---------- the views ----------
    const plain = (className, words) => {
      const node = el("pre", className);
      node.textContent = words;
      return node;
    };
    // Markdown asked of the server for the texts `texts` (each already cut to what it takes), in batches that answer one after
    // another: `into(index, result)` for each. A drawing takes in READ_MOST characters of HTML at most: each request asks for no
    // more than what is left of it (`most`, bytes, which are never fewer than the characters), and a text that comes back `room`
    // (it did not fit) or would take the drawing past it ends the asking (MF-10's second look: the batch that crossed the line was
    // taken in whole, about twice what was said). Stops when the view is drawn again or the panel shut (-1), else the index of the
    // first text not taken in (texts.length: all of them).
    async function ask(texts, generation, into) {
      const signal = state.fetches.signal;
      let taken = 0;
      for (let from = 0; from < texts.length;) {
        const most = Math.min(ANSWER_MOST, READ_MOST - taken);
        if (most <= 0) return from;
        let to = from;
        let chars = 0;
        while (to < texts.length && to - from < BATCH_ITEMS && (to === from || chars + texts[to].length <= BATCH_CHARS)) chars += texts[to++].length;
        const results = await render(texts.slice(from, to), most, signal);
        if (generation !== state.generation || !current) return -1;
        for (let at = from; at < to; at++) {
          const result = results?.[at - from] ?? { error: "failed" };
          if (result.error === "room" || (typeof result.html === "string" && taken + result.html.length > READ_MOST)) return at;
          if (typeof result.html === "string") taken += result.html.length;
          into(at, result);
        }
        from = to;
      }
      return texts.length;
    }
    const failed = () => t("没能按 Markdown 显示（太长，或写法太复杂），这一部分按文本显示");

    function drawText() {
      const shown = cutAt(words, SHOW_MOST);
      body.dataset.kind = kind;
      if (kind === "markdown") {
        const part = markdownPart(words);
        const holder = el("div", "dv-read-md loading");
        holder.append(plain("dv-read-text", part.text));
        body.append(holder);
        const waiting = say(t("正在渲染…"));
        if (part.cut) say(t("按 Markdown 只渲染了前 {0} 个字符（共 {1} 个），切到文本可以看全部", countSaid(part.text.length), countSaid(part.total)));
        const generation = state.generation;
        const shown = (result) => {
          waiting.remove();
          holder.classList.remove("loading");
          if (typeof result.html !== "string") {
            say(failed(), "warn");
            return;
          }
          const { fragment, whole } = adopt(result.html);
          holder.replaceChildren(fragment);
          if (!whole) say(t("这段 Markdown 太复杂，只显示了一部分，切到文本可以看全部"), "warn");
        };
        // (its HTML past what a drawing takes in: as any answer that is no HTML)
        ask([part.text], generation, (_, result) => shown(result)).then((reached) => {
          if (reached === 0) shown({ error: "room" });
        });
        return;
      }
      body.append(plain(kind === "code" ? "dv-read-code" : "dv-read-text", shown.text));
      if (shown.cut) say(t("只显示了前 {0} 个字符（共 {1} 个），复制原文仍然复制全部", countSaid(SHOW_MOST), countSaid(shown.total)));
    }

    function drawDialogue() {
      body.dataset.kind = kind === "auto" ? "dialogue" : kind;
      body.classList.add("dv-read-dialogue");
      const shownMessages = [];
      let used = 0;
      for (const message of messages.slice(0, MESSAGES_MOST)) {
        if (used >= SHOW_MOST) break;
        const part = cutAt(message.content, SHOW_MOST - used);
        used += part.text.length;
        shownMessages.push({ message, part });
      }
      const markdowns = []; // [{ holder, item, text }]
      const note = (item, words, tone = "") => item.append(el("div", `dv-reader-note${tone ? ` ${tone}` : ""}`, words));
      for (const { message, part } of shownMessages) {
        if (kind === "auto" && !state.guesses.has(message.place)) state.guesses.set(message.place, guessKind(message.content));
        const wanted = kind === "auto" ? state.guesses.get(message.place) : kind;
        const item = el("div", "dv-msg");
        item.dataset.role = roleKind(message.role);
        const top = el("div", "dv-msg-head");
        const role = el("span", "dv-msg-role", message.role.length > ROLE_SHOWN ? `${message.role.slice(0, ROLE_SHOWN)}…` : message.role);
        role.title = message.role.slice(0, 400);
        const one = el("button", "dv-tool icon dv-msg-copy");
        one.type = "button";
        one.title = t("复制原文");
        one.setAttribute("aria-label", t("复制原文"));
        one.insertAdjacentHTML("afterbegin", ICONS.copy);
        one.addEventListener("click", () => copy(message.content, one));
        top.append(role, one);
        const content = el("div", "dv-msg-body");
        if (message.content === "") content.append(el("span", "dv-msg-empty", t("（没有内容）")));
        else if (wanted === "markdown") {
          // What of the message is rendered: the part the panel shows, cut again to what one text is rendered of (said when cut).
          const md = markdownPart(part.text);
          const holder = el("div", "dv-read-md loading");
          holder.append(plain("dv-read-text", md.text));
          content.append(holder);
          markdowns.push({ holder, item, text: md.text });
          item.append(top, content);
          if (part.cut) note(item, t("这条消息只显示了前 {0} 个字符（共 {1} 个）", countSaid(md.text.length), countSaid(message.content.length)));
          else if (md.cut) note(item, t("这条消息按 Markdown 只渲染了前 {0} 个字符（共 {1} 个），切到文本可以看全部", countSaid(md.text.length), countSaid(message.content.length)));
          body.append(item);
          continue;
        } else content.append(plain(wanted === "code" ? "dv-read-code" : "dv-read-text", part.text));
        item.append(top, content);
        if (part.cut) note(item, t("这条消息只显示了前 {0} 个字符（共 {1} 个）", countSaid(part.text.length), countSaid(message.content.length)));
        body.append(item);
      }
      if (shownMessages.length < messages.length) say(t("还有 {0} 条消息没有显示，复制原文可以拿到全部", countSaid(messages.length - shownMessages.length)));
      if (markdowns.length) {
        const waiting = say(t("正在渲染…"));
        let problem = false;
        const generation = state.generation;
        ask(markdowns.map((each) => each.text), generation, (at, result) => {
          const { holder, item } = markdowns[at];
          holder.classList.remove("loading");
          if (typeof result.html !== "string") {
            problem = true;
            return;
          }
          const { fragment, whole } = adopt(result.html);
          holder.replaceChildren(fragment);
          if (!whole) note(item, t("这段 Markdown 太复杂，只显示了一部分，切到文本可以看全部"), "warn");
        }).catch(() => -1).then((reached) => {
          waiting.remove();
          if (generation !== state.generation) return;
          if (problem) say(failed(), "warn");
          if (reached >= 0 && reached < markdowns.length) {
            // Past what the panel takes in: the rest stay their words.
            for (const { holder } of markdowns.slice(reached)) holder.classList.remove("loading");
            say(t("按 Markdown 渲染出来的内容太多，后面 {0} 条消息按文本显示", countSaid(markdowns.length - reached)), "warn");
          }
        });
      }
    }

    function draw() {
      state.generation++;
      state.fetches.abort();
      state.fetches = new AbortController();
      body.replaceChildren();
      body.className = "dv-reader-body";
      notes.replaceChildren();
      if (messages) drawDialogue();
      else drawText();
      body.scrollTop = 0;
    }

    document.body.append(back);
    current = { back, abort, listen };
    abort.signal.addEventListener("abort", () => state.fetches.abort());
    mark();
    draw();
    panel.focus({ preventScroll: true });
  }

  return { open, close, get isOpen() { return current !== null; } };
}
