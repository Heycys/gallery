// The cut lines of a text shown read only (docs/folders.md "Plain text"): a
// line past 10,000 characters is cut there by the server (src/shared/text-tiers.mjs cutLines), what was cut said after it, "…还有 N
// 字", a mark of the page's, no text of the file: not selected, not found, not copied. The server says which lines (`cuts`: [[line
// from 0, characters cut]]); a page puts them in with the effect `setCuts` whenever it shows a text (`said(more)`: the mark's words).

import { RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";

class CutMark extends WidgetType {
  constructor(said) {
    super();
    this.said = said;
  }

  eq(other) {
    return other.said === this.said;
  }

  toDOM() {
    const mark = document.createElement("span");
    mark.className = "tv-cut";
    mark.textContent = this.said;
    mark.setAttribute("data-tv-cut", "");
    return mark;
  }

  ignoreEvent() {
    return true;
  }
}

/** The effect that sets the marks: `{ cuts: [[line, more]], said: (more) => string }`. */
export const setCuts = StateEffect.define();

const build = (doc, { cuts, said }) => {
  const builder = new RangeSetBuilder();
  for (const [line, more] of [...cuts].sort((a, b) => a[0] - b[0])) {
    if (!Number.isInteger(line) || line < 0 || line >= doc.lines) continue;
    builder.add(doc.line(line + 1).to, doc.line(line + 1).to, Decoration.widget({ widget: new CutMark(said(more)), side: 1 }));
  }
  return builder.finish();
};

/** The extension that draws the marks (none until `setCuts` says which). */
export const cutMarks = StateField.define({
  create: () => Decoration.none,
  update(marks, transaction) {
    for (const effect of transaction.effects) if (effect.is(setCuts)) return build(transaction.state.doc, effect.value);
    return transaction.docChanged ? marks.map(transaction.changes) : marks;
  },
  provide: (field) => EditorView.decorations.from(field),
});
