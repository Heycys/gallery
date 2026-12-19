// Swift for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows .swift.
// CodeMirror's legacy mode of it, read by a stream parser and made calm (./legacy.mjs: no red, the colours the style knows).
// An attribute (@objc, @MainActor) is an annotation, as Java's and Rust's are, not an XML attribute's string colour.
import { StreamLanguage } from "@codemirror/language";
import { swift } from "@codemirror/legacy-modes/mode/swift";
import { calm } from "./legacy.mjs";

/** Swift's stream mode, made calm (above). Exported for its tests. */
export const swiftMode = calm(swift, { rename: { attribute: "meta" } });

/** The language extension. */
export const language = () => StreamLanguage.define(swiftMode);
