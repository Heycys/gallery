// SQL for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows a .sql (standard SQL:
// a file says no dialect of its own).
import { sql } from "@codemirror/lang-sql";

/** The language extension. */
export const language = () => sql();
