import fs from "node:fs/promises";

// The rows of a large data file found without reading it into memory (stage P7; docs/folders.md "CSV and JSONL"): a JSONL's lines, a CSV's records
// (a line break inside quotes staying in its record, RFC 4180), read a chunk at a time from the disk.
//   rule(…)          how a file's rows end: its encoding's unit (1 byte, or 2 for UTF-16 LE or BE), its quote (none for a
//                    JSONL), its line ending (LF, CRLF alike; a CR alone for a file that has no LF)
//   walk(…)          the rows from a byte where one starts, in order, each told with its range (and its bytes, at most
//                    ROW_MOST of them): what a window, a sort or a filter reads
//   createRowIndex   a sparse index of where rows start: a checkpoint every STEP_ROWS rows or STEP_BYTES bytes, built in
//                    the background from the file's start (the server answers between its chunks), grown when the file
//                    is appended to (from the start of its last row, which may have gone on); a window read from the
//                    checkpoint before it. Its first rows are read before it is built (a window at row 0 needs none).

/** How many bytes a chunk read is (the index's; a query's are smaller, to give the server its turn more often). */
export const CHUNK = 1 << 20;
/** The bytes of one row read at most (a longer one is shown cut). */
export const ROW_MOST = 1 << 20;
const STEP_ROWS = 256;
const STEP_BYTES = 256 * 1024;
const CR = 13;
const LF = 10;

const tick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * The rule a file's rows end by: `unit` 1 (UTF-8, GB18030, a single-byte code) or 2 (UTF-16, `big` for big-endian);
 * `quote`: the quote's character code (a CSV's, 34 or 39), or null (a JSONL: a line is a row); `eol` LF (10: LF and
 * CRLF) or CR (13: a file of CRs alone). Returns { unit, eol, endOf(buffer, from, limit, state), content(buffer, from, end) }:
 * endOf the index in `buffer` of the line ending that ends the row going on at `from` (state.inQuote carried from one
 * chunk to the next), or -1 for none before `limit`; content the end of its bytes (a CR before an LF taken off).
 * state.quote is the next quote found at or after the last `from`, or Infinity for none to `limit`: kept from one row to
 * the next of the same chunk, so that a chunk with few quotes is not scanned to its end for each row (a 40 MB CSV with no
 * quote at all took 22 s of the server's one thread); the caller forgets it (state.quote = undefined) as it reads the next chunk.
 */
export function rule({ unit = 1, big = false, quote = null, eol = LF } = {}) {
  const two = (code) => Buffer.from(big ? [0, code] : [code, 0]);
  const eolBytes = unit === 2 ? two(eol) : null;
  const quoteBytes = unit === 2 && quote !== null ? two(quote) : null;
  // The next unit of `code` (its bytes `bytes` for UTF-16) at or after `from`, before `limit`, on a unit's boundary.
  const find = unit === 1
    ? (buffer, code, bytes, from, limit) => {
        const at = buffer.indexOf(code, from);
        return at >= 0 && at < limit ? at : -1;
      }
    : (buffer, code, bytes, from, limit) => {
        let at = from;
        for (;;) {
          at = buffer.indexOf(bytes, at);
          if (at < 0 || at + 1 >= limit) return -1;
          if (at % 2 === 0) return at;
          at++;
        }
      };
  const endOf = quote === null
    ? (buffer, from, limit) => find(buffer, eol, eolBytes, from, limit)
    : (buffer, from, limit, state) => {
        let at = from;
        let nl = -2;
        let qa = state.quote ?? -2;
        for (;;) {
          if (state.inQuote) {
            const close = find(buffer, quote, quoteBytes, at, limit);
            if (close < 0) return -1;
            state.inQuote = false;
            at = close + unit;
            continue;
          }
          if (nl !== Infinity && nl < at) nl = find(buffer, eol, eolBytes, at, limit), nl = nl < 0 ? Infinity : nl;
          if (qa !== Infinity && qa < at) qa = find(buffer, quote, quoteBytes, at, limit), qa = qa < 0 ? Infinity : qa;
          state.quote = qa;
          if (nl === Infinity && qa === Infinity) return -1;
          if (nl < qa) return nl;
          state.inQuote = true;
          at = qa + unit;
        }
      };
  const isCr = (buffer, at) => (unit === 1 ? buffer[at] === CR : big ? buffer[at] === 0 && buffer[at + 1] === CR : buffer[at] === CR && buffer[at + 1] === 0);
  const content = (buffer, from, end) => (eol === LF && end - unit >= from && isCr(buffer, end - unit) ? end - unit : end);
  return { unit, eol, endOf, content };
}

/**
 * The rows of `file` from byte `offset`, where row number `row` starts, by `cut` (rule's): `visit(row, start, end, bytes,
 * { tail, size })` for each in order (start, end: its bytes' range in the file, a CR before its LF and the line ending left
 * out; bytes: a Buffer of them, at most ROW_MOST, valid during the call alone, or null when `bytes` is false; size: its
 * length in bytes; tail: the last row, which no line ending ends), until it returns false or the file ends. Resolves to
 * { row (the number of the row after the last one told), next (where it starts), eof (the bytes read to), inQuote (the
 * file's end reached inside a quote: its last row's quote never closed, a CSV's) }. `onChunk(pos)` after each chunk read;
 * `chunk`: its size; `stopped()`: true stops it between two rows; `handle`: the file open already (a paste reads many runs
 * of rows through one: MF-14's review, its #2), left open.
 */
export async function walk(file, { offset = 0, row = 0, cut, visit, bytes = true, chunk = CHUNK, onChunk = null, stopped = () => false, handle: given = null }) {
  const handle = given ?? (await fs.open(file, "r"));
  const buffer = Buffer.allocUnsafe(chunk);
  const state = { inQuote: false };
  let pos = offset; // the file's byte at buffer[0]
  let start = offset; // where the row going on starts
  let pieces = []; // its bytes in chunks before this one (ROW_MOST at most)
  let kept = 0;
  let size = 0;
  try {
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, chunk, pos);
      const limit = cut.unit === 2 ? bytesRead & ~1 : bytesRead;
      if (limit <= 0) break;
      state.quote = undefined; // the buffer holds another chunk now: where the next quote is, looked for again
      let from = 0;
      for (;;) {
        const end = cut.endOf(buffer, from, limit, state);
        if (end < 0) break;
        const own = Math.max(0, start - pos);
        let made = null;
        let length;
        if (!pieces.length) {
          const stop = cut.content(buffer, own, end);
          length = stop - own;
          if (bytes) made = buffer.subarray(own, Math.min(stop, own + ROW_MOST));
        } else {
          // A row that began in an earlier chunk: its pieces and this chunk's part, the CR before the LF taken off.
          const whole = Buffer.concat([...pieces, buffer.subarray(own, end)]);
          const stop = cut.content(whole, 0, whole.length);
          length = size + (end - own) - (whole.length - stop);
          made = bytes ? whole.subarray(0, Math.min(stop, ROW_MOST)) : null;
        }
        const go = visit(row, start, start + length, made, { tail: false, size: length });
        row++;
        start = pos + end + cut.unit;
        from = end + cut.unit;
        pieces = [];
        kept = 0;
        size = 0;
        if (go === false || stopped()) return { row, next: start, eof: pos + limit };
      }
      const own = Math.max(0, start - pos);
      if (own < limit) {
        size += limit - own;
        if (bytes && kept < ROW_MOST + 4) {
          const piece = Buffer.from(buffer.subarray(own, Math.min(limit, own + ROW_MOST + 4 - kept)));
          pieces.push(piece);
          kept += piece.length;
        } else if (!bytes && !pieces.length) pieces.push(Buffer.alloc(0)); // the row began before: told as one that did
      }
      pos += limit;
      onChunk?.(pos);
      if (stopped()) return { row, next: start, eof: pos };
      if (limit < chunk) break;
      await tick();
    }
    if (start < pos) {
      const whole = bytes ? Buffer.concat(pieces) : null;
      visit(row, start, pos, whole ? whole.subarray(0, ROW_MOST) : null, { tail: true, size: pos - start });
      return { row: row + 1, next: start, eof: pos, tail: true, inQuote: Boolean(state.inQuote) };
    }
    return { row, next: start, eof: pos, inQuote: false };
  } finally {
    if (!given) await handle.close().catch(() => {});
  }
}

/**
 * The index of `file`'s rows (above): `cut` (rule's); `start`, the byte its first row starts at (after a BOM);
 * `onProgress({ rows, done, scanned })` as it grows (a chunk at a time); `chunk`: the bytes a read takes (CHUNK). Returns { run() (build it: starts once, again
 * after grow()), grow() (the file was appended to: go on from the start of its last row), stop(), read(from, count) (the
 * rows from number `from`: [{ row, start, end, bytes, size, tail }]), startOf(row), checkpoint(row) ([the row number and the
 * offset of the checkpoint at or before row `row`]: where a walk to it starts), get count (rows known: those ended by a line
 * ending, and the last one once it is built), get done, get scanned (bytes read), get checkpoints, get open (built, the
 * file's end inside a quote: its last row's never closed, rows put after it would be read into it) }.
 */
export function createRowIndex({ file, cut, start = 0, onProgress = () => {}, chunk = CHUNK }) {
  const rows = [0]; // checkpoint: row number
  const offsets = [start]; // checkpoint: where it starts
  let ended = 0; // rows ended by a line ending, counted so far
  let next = start; // where the row after them starts
  let scanned = start;
  let tail = false;
  let open = false; // the end reached inside a quote (built)
  let done = false;
  let running = null;
  let again = false;
  let stopped = false;
  let halting = false; // halt(): the build stops between two rows, to go on later (the file written meanwhile)

  const mark = (row, offset) => {
    if (row - rows.at(-1) >= STEP_ROWS || offset - offsets.at(-1) >= STEP_BYTES) {
      rows.push(row);
      offsets.push(offset);
    }
  };
  const tell = () => onProgress({ rows: ended + (tail ? 1 : 0), done, scanned });

  // The rows read from where the index stands (the file's start, or the start of its last row after grow()) to the
  // file's end, a checkpoint kept as rows start; done once it reaches the end, again when grow() came meanwhile.
  async function build() {
    do {
      again = false;
      done = false;
      tail = false;
      const result = await walk(file, {
        offset: next,
        row: ended,
        cut,
        chunk,
        bytes: false,
        stopped: () => stopped || halting,
        visit: (row, rowStart, end, made, facts) => {
          mark(row, rowStart);
          if (!facts.tail) ended = row + 1;
        },
        onChunk: (pos) => {
          scanned = pos;
          tell();
        },
      });
      next = result.next;
      if (stopped || halting) {
        // Halted between two rows: `ended` rows read, the next one starting at `next`; the scan goes on from there.
        scanned = next;
        return;
      }
      scanned = result.eof;
      tail = Boolean(result.tail);
      open = Boolean(result.inQuote);
      done = true;
      tell();
    } while (again && !stopped && !halting);
  }

  // The checkpoint at or before row `row`: [its row, its offset].
  const before = (row) => {
    let low = 0;
    let high = rows.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (rows[middle] <= row) low = middle;
      else high = middle - 1;
    }
    return [rows[low], offsets[low]];
  };

  /** The rows from number `from`, `count` of them at most (fewer at the file's end), each with its bytes. */
  async function read(from, count) {
    const [row, offset] = before(from);
    const found = [];
    if (count <= 0) return found;
    await walk(file, {
      offset,
      row,
      cut,
      chunk: Math.min(chunk, 256 * 1024),
      visit: (each, rowStart, end, made, facts) => {
        if (each < from) return true;
        found.push({ row: each, start: rowStart, end, bytes: made ? Buffer.from(made) : Buffer.alloc(0), size: facts.size, tail: facts.tail });
        return found.length < count;
      },
    });
    return found;
  }

  return {
    run() {
      if (stopped) return Promise.resolve();
      if (running) {
        again = true;
        return running;
      }
      running = build().finally(() => {
        running = null;
      });
      return running;
    },
    grow() {
      if (stopped) return;
      if (running) {
        again = true;
        return;
      }
      // A last row with no line ending may have gone on: read again from its start.
      tail = false;
      done = false;
      this.run();
    },
    stop() {
      stopped = true;
    },
    /**
     * The build stopped between two rows (resolves once it has), so that the file can be written under it: what it read
     * stays (checkpoints, rows ended), edited() and rewind() say what the write changed, run() goes on from there.
     */
    async halt() {
      if (!running) return;
      halting = true;
      try {
        await running;
      } finally {
        halting = false;
      }
    },
    /**
     * The file written by Gallery itself (docs/folders.md "Writing a data file"): the bytes of row `row` from its start
     * on changed by `delta` (a cell's words longer or shorter; rows taken out or put in before the next one) and the
     * rows after it moved by `rows` (any count: k rows put in at `row`, `rows` k, its start where row `row` started; k rows
     * taken out from `row` on, `rows` -k, `delta` minus their bytes and line endings). Every checkpoint after the row moves
     * with them; one on a row taken out goes (it would name a row before `row` at a place past it: rows `row` + 1 to
     * `row` + k - 1 of k taken out), as does one left on the same row as the one before it. Rows taken out past what the
     * build has read: the caller has it built first (they would move `ended` before `row`).
     */
    edited({ row, delta = 0, rows: moved = 0 }) {
      for (let at = 0; at < rows.length; at++) {
        if (rows[at] <= row) continue;
        if (moved < 0 && rows[at] < row - moved) {
          rows.splice(at, 1);
          offsets.splice(at, 1);
          at--;
          continue;
        }
        rows[at] += moved;
        offsets[at] += delta;
      }
      // A row taken out: the checkpoint after it may now stand on the row's own (the same row, the same place).
      for (let at = rows.length - 1; at > 0; at--) if (rows[at] <= rows[at - 1]) {
        rows.splice(at, 1);
        offsets.splice(at, 1);
      }
      if (row < ended) {
        ended += moved;
        next += delta;
        if (done) scanned = Math.max(next, scanned + delta);
      }
    },
    /**
     * edited() of many rows at once (a paste, MF-14): `changes` [{ row, delta }] in the order of their rows, each row's bytes
     * changed in place by `delta` (none put in or taken out). One pass over the checkpoints, whatever their count: each moved
     * by the deltas of the rows before it.
     */
    editedMany(changes) {
      if (!changes.length) return;
      let at = 0;
      let shift = 0;
      for (let point = 0; point < rows.length; point++) {
        while (at < changes.length && changes[at].row < rows[point]) shift += changes[at++].delta;
        offsets[point] += shift;
      }
      let before = 0;
      for (const change of changes) if (change.row < ended) before += change.delta;
      if (before) {
        next += before;
        if (done) scanned = Math.max(next, scanned + before);
      }
    },
    /**
     * The rows from number `row` on (which starts at `offset`) read again: the file's end written (a row put after the
     * last, the last taken out). What the index knew of them is dropped; run() reads them (a few rows: the end).
     */
    rewind(row, offset) {
      if (row > ended) {
        // Not read that far yet: the build reaches it.
        tail = false;
        done = false;
        return;
      }
      while (rows.length > 1 && rows.at(-1) > row) {
        rows.pop();
        offsets.pop();
      }
      if (rows.at(-1) === row && offsets.at(-1) !== offset) offsets[offsets.length - 1] = offset;
      ended = Math.min(ended, row);
      next = offset;
      scanned = offset;
      tail = false;
      done = false;
    },
    read,
    checkpoint: (row) => before(row),
    async startOf(row) {
      const [at, offset] = before(row);
      if (at === row) return offset;
      let found = null;
      await walk(file, { offset, row: at, cut, bytes: false, visit: (each, rowStart) => {
        if (each < row) return true;
        found = rowStart;
        return false;
      } });
      return found;
    },
    get count() {
      return ended + (done && tail ? 1 : 0);
    },
    get done() {
      return done;
    },
    get open() {
      return done && open;
    },
    get scanned() {
      return scanned;
    },
    get checkpoints() {
      return rows.length;
    },
    get running() {
      return running;
    },
  };
}
