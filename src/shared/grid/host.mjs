// The page a table's core (src/shared/grid/: docs/render.md "A table's core") is drawn on: the language its words are said
// in and how an element of it shows a tip. Each host tells them once, as its bundle or its page loads (useHost): a
// database's drawing (render/kit/database/words.js) the kit's language (the UI's while Gallery shows the page, else the
// page's lang: kitLanguage) and the kit's tips (data-doc-tip, which the kit's runtime shows); a data file's page the UI's
// language and its own. Until one tells, Chinese and a title. Asked each time (a page whose language changes says the next
// word in the new one), never at a module's load.

const host = {
  language: () => "zh",
  tip: (node, words) => {
    if (words === null) node.removeAttribute("title");
    else node.setAttribute("title", words);
  },
};

/**
 * What the page tells the core: `language()` ("zh" or "en"), `tip(node, words)` (`words` null: none). Returns what it
 * told before ({ language, tip }), to be told again (a test's).
 */
export function useHost({ language, tip: tipOf } = {}) {
  const before = { ...host };
  if (language) host.language = language;
  if (tipOf) host.tip = tipOf;
  return before;
}

/** The language the core speaks now: "zh" or "en". */
export const speaking = () => (host.language() === "en" ? "en" : "zh");

/**
 * `node` given the tip `words` as the page shows tips (null, undefined or false: its tip taken off; any words, empty ones
 * too, a tip, as an attribute h() writes). Returns `node`.
 */
export function tip(node, words) {
  host.tip(node, words === null || words === undefined || words === false ? null : String(words));
  return node;
}
