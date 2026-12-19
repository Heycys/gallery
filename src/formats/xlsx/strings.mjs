import { LimitError } from "./package.mjs";

// Texts as a workbook's reader keeps them: one run of UTF-8 bytes and where each text ends (a pool: text i is bytes[ends[i - 1],
// ends[i]), the first from 0), which crosses from a worker to the server's thread as two buffers (transferred, not copied) and is
// read back a text at a time (a TextDecoder over a view): millions of texts are no millions of strings on either side.
// The shared string table (xl/sharedStrings.xml) is read into one: each <si> its plain text, the runs of a rich text joined, the
// phonetic runs (<rPh>, a reading of the text written above it) left out, Excel's escapes read (_x000D_ is a carriage return,
// _x005F_ an underscore that would otherwise start one), a <t> that does not say xml:space="preserve" trimmed as Excel trims it. Its
// count attributes are not trusted. Past STRINGS_MOST (bytes or texts) the table is read no further (`truncated`): a cell of a text
// past what was read is shown as a placeholder, not a wrong text (./display.mjs).

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A pool texts are added to: add(text) → its index; done() → { bytes, ends, count } (exactly sized, ready to transfer). */
export function createTextPool(capacity = 1 << 12) {
  let bytes = new Uint8Array(Math.max(16, capacity));
  let ends = new Uint32Array(64);
  let used = 0;
  let count = 0;
  return {
    get count() {
      return count;
    },
    get size() {
      return used;
    },
    add(text) {
      const most = text.length * 3;
      if (used + most > bytes.length) {
        let next = bytes.length * 2;
        while (next < used + most) next *= 2;
        const grown = new Uint8Array(next);
        grown.set(bytes.subarray(0, used));
        bytes = grown;
      }
      used += encoder.encodeInto(text, bytes.subarray(used)).written;
      if (count === ends.length) {
        const grown = new Uint32Array(ends.length * 2);
        grown.set(ends);
        ends = grown;
      }
      ends[count] = used;
      count += 1;
      return count - 1;
    },
    /** Its texts, exactly sized (the growing buffers themselves cut to size, never copied beside: hundreds of MB of strings). */
    done() {
      return { bytes: new Uint8Array(bytes.buffer.transfer(used)), ends: new Uint32Array(ends.buffer.transfer(count * 4)), count };
    },
  };
}

/** The first `most` characters of `text` (one fewer where a surrogate pair would be cut in two). */
export const firstOf = (text, most) => {
  if (text.length <= most) return text;
  const last = text.charCodeAt(most - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? most - 1 : most);
};

/**
 * Text `index` of pool `pool` ({ bytes, ends }), or null when the pool has no such text: its first `most` characters, no more of
 * it than that read (a window of cells of megabytes each reads what it shows).
 */
export function textOf(pool, index, most = Infinity) {
  if (!pool || !(index >= 0) || index >= pool.ends.length) return null;
  const from = index === 0 ? 0 : pool.ends[index - 1];
  const to = pool.ends[index];
  if (to - from <= most) return decoder.decode(pool.bytes.subarray(from, to));
  // a character is 3 bytes at most (a pair of them 4): these hold more than `most`, the last perhaps cut, and that one left out
  return firstOf(decoder.decode(pool.bytes.subarray(from, Math.min(to, from + (most + 1) * 3))), most);
}

/** The buffers of a pool (to transfer). */
export const poolBuffers = (pool) => (pool ? [pool.bytes.buffer, pool.ends.buffer] : []);

const ESCAPE = /_x([0-9A-Fa-f]{4})_/g;
/** A text of a workbook with Excel's _xHHHH_ escapes read. */
export const unescapeText = (text) => (text.indexOf("_x") < 0 ? text : text.replace(ESCAPE, (_, hex) => String.fromCharCode(parseInt(hex, 16))));

// A text without its XML white space at the ends (a loop, not an expression: a long run of spaces inside is read once).
const isBlank = (code) => code === 32 || code === 9 || code === 10 || code === 13;
function trimmed(text) {
  let from = 0;
  let to = text.length;
  while (from < to && isBlank(text.charCodeAt(from))) from += 1;
  while (to > from && isBlank(text.charCodeAt(to - 1))) to -= 1;
  return from === 0 && to === text.length ? text : text.slice(from, to);
}
/** The characters of one text kept (Excel holds a cell to 32,767: ./xml.mjs TEXT_MOST for a part that is not one's). */
const RICH_MOST = 1 << 22;

/**
 * The text of a <si> or of an <is> as a handler sees it go by: start() at its start, open(tag) and close(name) for what is inside,
 * text(string), then end() → its text. <t> outside a phonetic run is the text; xml:space="preserve" on the <t> keeps its spaces at
 * the ends.
 */
export function createRichText(tokens) {
  let parts = [];
  let inT = false;
  let keep = false;
  let phonetic = 0;
  let length = 0;
  return {
    start() {
      length = 0;
      parts = [];
      inT = false;
      phonetic = 0;
    },
    open(tag) {
      if (tag.name === "rPh") phonetic += tag.self ? 0 : 1;
      else if (tag.name === "t" && phonetic === 0 && !tag.self) {
        inT = true;
        keep = tag.get("xml:space") === "preserve";
        tokens().keepText = true;
      }
    },
    close(name) {
      if (name === "rPh") phonetic = Math.max(0, phonetic - 1);
      else if (name === "t" && inT) {
        inT = false;
        tokens().keepText = false;
      }
    },
    text(text) {
      if (!inT || length >= RICH_MOST) return;
      const piece = keep ? text : trimmed(text);
      parts.push(piece);
      length += piece.length;
    },
    end() {
      return unescapeText(parts.length === 1 ? parts[0] : parts.join(""));
    },
  };
}

/**
 * The shared string table, part `name` of package `pkg`, read within `limits` (STRINGS_BYTES, STRINGS_COUNT): { bytes, ends,
 * count, truncated } (no part: an empty table).
 */
export async function readStrings(pkg, name, limits) {
  const pool = createTextPool(1 << 16);
  let truncated = false;
  if (name) {
    const handler = {
      inItem: false,
      open(tag) {
        if (tag.name === "si") {
          this.inItem = true;
          rich.start();
        } else if (this.inItem) rich.open(tag);
      },
      close(name) {
        if (name === "si" && this.inItem) {
          this.inItem = false;
          pool.add(rich.end());
          if (pool.size > limits.STRINGS_BYTES || pool.count >= limits.STRINGS_COUNT) {
            truncated = true;
            this.tokens.halted = true;
          }
        } else if (this.inItem) rich.close(name);
      },
      text(text) {
        if (this.inItem) rich.text(text);
      },
    };
    const rich = createRichText(() => handler.tokens);
    try {
      await pkg.parse(name, handler);
    } catch (error) {
      // the inflated bytes run out: the table as far as it was read; its time runs out: the catalog's (the workbook too complex)
      if (!(error instanceof LimitError) || error.reason === "time") throw error;
      truncated = true;
    }
  }
  return { ...pool.done(), truncated };
}
