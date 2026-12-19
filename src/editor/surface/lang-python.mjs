// Python for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows a .py or .pyw.
import { python } from "@codemirror/lang-python";

/** The language extension. */
export const language = () => python();
