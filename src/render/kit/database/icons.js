// The pictures of a database's option icons (an option's `icon`: an emoji, an icon of the 图标 tab, an image of the
// document's folder), which the drawing has no means of its own to make: the page carries one of each value its
// options say (src/shared/database.mjs ICONS_CLASS, put in by src/render/database-icons.mjs), and the page editor
// gives one for a value it does not carry (an icon picked on the page, an Agent's write taken in), asked by
// doc-database-icon on the host (`need`: the values; `put(value, picture)`, which keeps it there). Which values are
// icons is the page's to say (it makes none of another), so the drawing stays free of the icons' rules.
import { ICONS_CLASS } from "../../../shared/database.mjs";
import { h } from "../../../shared/grid/dom.mjs";

const storeOf = (host) => host.querySelector(`:scope > .${ICONS_CLASS}`);

/** The picture of icon `value` the page carries for database `host`: a copy of its nodes to put in a drawing, or null. */
export function pictureOf(host, value) {
  const held = [...(storeOf(host)?.children ?? [])].find((each) => each.getAttribute("data-icon") === value);
  return held && held.firstChild ? [...held.childNodes].map((node) => node.cloneNode(true)) : null;
}

/** Icon `value`'s picture (`nodes`: an element, or several) kept in database `host` for its drawings, in place of one it held. */
export function keepPicture(host, value, nodes) {
  let store = storeOf(host);
  if (!store) {
    store = h("div", { class: ICONS_CLASS, hidden: true });
    host.append(store);
  }
  for (const each of [...store.children]) if (each.getAttribute("data-icon") === value) each.remove();
  store.append(h("span", { "data-icon": value }, nodes));
}

/**
 * What draws icons of `host` asks for: `of(value)`, the picture of an icon (a copy of the nodes to show), or null
 * where the page carries none, which it then asks the page for once (doc-database-icon `need`), `drawn()` told as
 * the picture comes; where no page answers (an export, a presentation) or the value is no icon, none comes.
 */
export function createPictures(host, drawn) {
  const asked = new Set();
  return {
    of(value) {
      if (typeof value !== "string" || value === "") return null;
      const held = pictureOf(host, value);
      if (held || asked.has(value)) return held;
      asked.add(value);
      host.dispatchEvent(new CustomEvent("doc-database-icon", { bubbles: true, cancelable: true, detail: { need: [value], put: (one, nodes) => {
        if (one !== value || !host.isConnected) return;
        keepPicture(host, one, nodes);
        drawn();
      } } }));
      return pictureOf(host, value);
    },
  };
}
