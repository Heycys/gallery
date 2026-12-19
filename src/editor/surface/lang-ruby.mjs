// Ruby for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows .rb, .rake, .gemspec and the whole names Gemfile and Rakefile.
// CodeMirror's legacy mode of it, read by a stream parser and made calm (./legacy.mjs: no red, the colours the style knows).
// A constant and a class's name (Foo, Bar) is a type's name, not an XML tag's constant colour; an instance variable (@name) a variable, not a property.
import { StreamLanguage } from "@codemirror/language";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { calm } from "./legacy.mjs";

/** Ruby's stream mode, made calm (above). Exported for its tests. */
export const rubyMode = calm(ruby, { rename: { tag: "typeName", propertyName: "variableName" } });

/** The language extension. */
export const language = () => StreamLanguage.define(rubyMode);
