// Obsidian's task statuses, read in a vault's Markdown (the Obsidian alignment's S7, docs/folders.md "Obsidian's task
// statuses"): a micromark extension of the parse's (parse.mjs, a vault's options alone) by which a list item whose first
// words are a box of any one character but a space, `x` or `X` (`- [/] 进行中`, `- [?] x`, `- [-] x`, `- [>] x`) is a task
// that is done, as Obsidian 1.13.7 to 1.15 was seen to read one (the alignment's table, rows F5 and F6: every status but a
// space is checked, the reading view's `is-checked`), not words. Written here from what was seen and the rule as it is
// specified, not from another Obsidian parser's code; the construct shaped as GFM's (THIRD-PARTY-NOTICES.md):
//   - the box as GFM's (micromark-extension-gfm-task-list-item: the first words of the first paragraph of a list item, a
//     space or a tab after its `]`, and words after that on its line or a line after it: `- [/]` alone is words, as
//     `- [ ]` alone is), its character one UTF-16 unit that is no white space (a character past U+FFFF, two of them, is none:
//     `[🔥]` words; `[]`, `[ab]` words, as Obsidian reads them; no control character and no U+FFFD, which micromark makes of a
//     NUL: `[\0]` and `[\uFFFD]` words, as outside a vault, the file's byte never written as the other);
//   - the tokens GFM's own (taskListCheck, its markers, taskListCheckValueChecked), so that mdast-util-gfm-task-list-item makes
//     the item `checked: true` and takes the box out of its paragraph as for `[x]`; GFM's own construct reads ` `, `x` and `X`
//     (this one does not), so a file outside a vault reads as it ever did.
// The character itself is the file's to keep: the view draws the task as any done one, its character on the item (render.mjs:
// data-md-task-char, shared/components/markdown.mjs TASK_STATUS) and its unit (`box`, which put.mjs reads its box by: source.mjs
// itemMarker); a click writes ` ` for it, one character, and `x` for the next; the click's undo the character again.

import { isTaskStatus } from "../../shared/components/markdown.mjs";

const OPEN = 91; // [
const CLOSE = 93; // ]

// micromark's codes: null the end, below -2 a line ending, -2 a tab, -1 a virtual space.
const lineEnding = (code) => code !== null && code < -2;
const space = (code) => code === -2 || code === -1 || code === 32;
/** Whether `code` (micromark's) is a status of Obsidian's that GFM reads none of (isTaskStatus): one character, no white space, not x or X, no U+FFFD (a NUL). */
export const customStatus = (code) => code !== null && code >= 0 && isTaskStatus(String.fromCharCode(code));

// After the box's space: something on its line (micromark-extension-gfm-task-list-item's spaceThenNonSpace).
const spaceThenWords = {
  partial: true,
  tokenize(effects, ok, nok) {
    return start;
    function start(code) {
      effects.enter("whitespace");
      return more(code);
    }
    function more(code) {
      if (space(code)) {
        effects.consume(code);
        return more;
      }
      effects.exit("whitespace");
      return code === null ? nok(code) : ok(code);
    }
  },
};

const statusCheck = {
  name: "obsidianTaskStatus",
  tokenize(effects, ok, nok) {
    const self = this;
    return open;
    function open(code) {
      if (code !== OPEN || self.previous !== null || !self._gfmTasklistFirstContentOfListItem) return nok(code);
      effects.enter("taskListCheck");
      effects.enter("taskListCheckMarker");
      effects.consume(code);
      effects.exit("taskListCheckMarker");
      return inside;
    }
    function inside(code) {
      if (!customStatus(code)) return nok(code);
      effects.enter("taskListCheckValueChecked");
      effects.consume(code);
      effects.exit("taskListCheckValueChecked");
      return close;
    }
    function close(code) {
      if (code !== CLOSE) return nok(code);
      effects.enter("taskListCheckMarker");
      effects.consume(code);
      effects.exit("taskListCheckMarker");
      effects.exit("taskListCheck");
      return after;
    }
    function after(code) {
      if (lineEnding(code)) return ok(code);
      if (space(code)) return effects.check(spaceThenWords, ok, nok)(code);
      return nok(code);
    }
  },
};

/** The micromark extension: a vault's task of a status of its own (above). */
export const obsidianTasks = () => ({ text: { [OPEN]: statusCheck } });

/**
 * The status of the task whose box starts at `at` of `md` (its `[`), when it is one this extension reads (a character GFM does
 * not): the character; else null. render.mjs records it on the item's unit.
 */
export function customBox(md, at) {
  if (md.charCodeAt(at) !== OPEN || md.charCodeAt(at + 2) !== CLOSE) return null;
  return customStatus(md.charCodeAt(at + 1)) ? md[at + 1] : null;
}
