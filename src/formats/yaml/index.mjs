import { plainView } from "../text/index.mjs";

// A .yaml or .yml of a local folder (docs/folders.md "Plain text"): shown
// and searched as its text is (../text/index.mjs plainView), never parsed here. From MF-8 its text is edited on the text surface
// as a .txt's is (its edits ../text/plan.mjs's), and its outline and syntax problems are ./outline.mjs's, which only a YAML page
// (and gallery check of a YAML file) loads: never this module, which every search of a folder loads.

/** The view of a .yaml or a .yml (plainView's). */
export const view = (text, options = {}) => plainView(text, { ...options, format: "yaml" });
