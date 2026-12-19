// XML for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows an .xml. A tag is never
// closed for the reader as they type (autoCloseTags off): the text is what they write.
import { xml } from "@codemirror/lang-xml";

/** The language extension. */
export const language = () => xml({ autoCloseTags: false });
