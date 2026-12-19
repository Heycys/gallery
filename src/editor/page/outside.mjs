// Whose writes someone else's are, as the page says them (docs/editor.md "Agent's changes"; docs/folders.md "The
// review"): a Gallery document's are an Agent's, a local folder's 外部修改 (its map's `outside`, the edit service's format:
// an Agent, Obsidian, an editor, git alike, which Gallery tells no one from the others). Set once as the editor starts
// (editor.mjs), asked where the page names the writer: the review's bar and the page as it was before (changes/), the
// conflict cards (conflicts.mjs), the editor's notices. The words are each the UI's (t()), the writer kept "agent".

let outside = false;

/** The page is a local folder's document's (its map's `outside`). */
export const setOutside = (on) => {
  outside = on === true;
};

/** Whether someone else's write is 外部修改 here. */
export const isOutside = () => outside;

/** The words naming the writer: `agent`'s on a Gallery document, `external` on a local folder's. */
export const said = (agent, external) => (outside ? external : agent);
