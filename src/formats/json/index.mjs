import { plainView } from "../text/index.mjs";

// A .json of a local folder (docs/folders.md "Plain text"): shown and
// searched as its text is (../text/index.mjs plainView), read only, never parsed here. MF-7 gives it its tree.

/** The view of a .json (plainView's). */
export const view = (text, options = {}) => plainView(text, { ...options, format: "json" });
