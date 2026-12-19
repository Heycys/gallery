// INI for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows .ini, .properties and the whole names .editorconfig and .npmrc.
// CodeMirror's legacy mode of it, read by a stream parser and made calm (./legacy.mjs: no red, the colours the style knows).
// CodeMirror's `properties` mode: a section's header is a keyword (as a TOML table's), a key the property's colour and a value the string's (as a YAML's
// are). Ctrl+/ comments lines with ; (the mode names none). A .properties file (Java's) is read by the same mode, which reads its # and !
// comments too; Ctrl+/ writes ; there as well (one language, one comment token), which Java's own reader does not take for a comment.
import { StreamLanguage } from "@codemirror/language";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { calm } from "./legacy.mjs";

/** INI's stream mode, made calm (above). Exported for its tests. */
export const iniMode = calm(properties, { rename: { header: "keyword", def: "propertyName", quote: "string" }, languageData: { commentTokens: { line: ";" } } });

/** The language extension. */
export const language = () => StreamLanguage.define(iniMode);
