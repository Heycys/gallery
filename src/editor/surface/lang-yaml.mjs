// YAML for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows a .yaml or .yml.
// With it the gutter of syntax problems and their look: the problems are
// the server's (src/formats/yaml/outline.mjs), set by the page (src/editor/page/text-view/yaml.mjs: setDiagnostics), a dot in
// the gutter and a wavy line under the place, the words on hover in a card of Gallery's (no line round it, its shadow, its corners);
// its Tab spaces (./indent.mjs: a tab is no indentation of YAML's), its indent unit two spaces.
import { yaml } from "@codemirror/lang-yaml";
import { lintGutter } from "@codemirror/lint";
import { EditorView } from "@codemirror/view";
import { spacesForTab } from "./indent.mjs";

const LOOK = EditorView.theme({
  "& .cm-tooltip.cm-tooltip-lint, & .cm-tooltip.cm-tooltip-hover": { border: "none", borderRadius: "var(--ge-r-ctl)", backgroundColor: "var(--ge-bg)", color: "var(--tv-text)", boxShadow: "var(--ge-shadow)", padding: "2px 0", maxWidth: "420px" },
  "& .cm-diagnostic": { padding: "6px 12px", borderLeft: "none", whiteSpace: "normal" },
  "& .cm-diagnostic-error, & .cm-diagnostic-warning, & .cm-diagnostic-info": { borderLeft: "none" },
  "& .cm-diagnosticSource": { display: "none" },
  "& .cm-gutter-lint": { width: "14px" },
  "& .cm-gutter-lint .cm-gutterElement": { padding: "0 0 0 2px" },
});

/** The language extension, with the gutter of its syntax problems and their look, and Tab as spaces. */
export const language = () => [yaml(), lintGutter(), spacesForTab(), LOOK];
