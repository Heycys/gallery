// What micromark keeps of a tokenizer it is done with (md-parse-bound, 2026-12-12: the memory of a large Markdown file's parse).
// micromark 4.0.3 reads a file's paragraphs, table cells, headings and the like each
// with a tokenizer of its own (micromark/lib/create-tokenizer.js, made by micromark-util-subtokenize as it reads the events of the
// one around it), and every event a tokenizer made holds that tokenizer's context to the end of the parse (event[2]: what
// mdast-util-from-markdown slices a token's text with), so each tokenizer stays whole, with its closures, its effects and its
// chunks: some 2.8 KB each, measured, for a cell of one word. A 2 MB file of list items or table rows has 150,000 to 215,000 of
// them, 400 to 600 MB of the parse's peak (the whole of it 0.5 to 1.1 GB, kept until the tree is made).
//
// Here a tokenizer, once it has read its last chunk (the write that ends with null: micromark writes nothing to it after), is
// made to hold no more than a copy of its chunks (the strings themselves shared) and its parser (finish): the two methods
// anything reads of a finished tokenizer's context, sliceStream (the next pass of the subtokenizer slices the chunks of a token it
// reads again, then asks `parser` for the tokenizer of its content) and sliceSerialize (the tree's compiler, which calls it
// detached from the context), put in place of its own, each the same function of the same chunks as micromark's (sliceChunks,
// serializeChunks: create-tokenizer.js's own, which it does not export, copied here as they are), and the methods that would read
// or write its state (write, now, defineSkip) ones that refuse; so nothing holds the closure createTokenizer made it in, which the
// garbage collector then takes. The events are the same events, their tokens and contexts the same objects (tests/unit/
// markdown-light.mjs: the tree of every document of its corpora the same as without, and each finished tokenizer's slices of
// every token of its events compared with micromark's own before it is let go).
//
// How it gets at the tokenizers: micromark makes them through the parser object it passes to every construct (`this.parser`),
// whose factories (flow, content, text, string) subtokenize and the document's containers call; a flow construct of the null key
// (tried where any flow block may start, and never taken: it fails at once, so the events are the ones without it) wraps those
// factories the first time it sees a parser. Tokenizers made before (the document's and its first flow's: one of each a file)
// stay as they are. Installed only on
// a micromark whose tokenizer and slices are those it was made against (`agrees`, run once as the module loads: a few
// documents read with and without, every slice compared), else not at all (the parse as micromark's); a micromark other than
// 4.0.3 is looked at again (tests/unit/markdown-light.mjs fails on another).

import { parse, postprocess, preprocess } from "micromark";

/** micromark's sliceChunks (create-tokenizer.js, 4.0.3): the chunks of `token` from `chunks`. */
function sliceChunks(chunks, token) {
  const startIndex = token.start._index;
  const startBufferIndex = token.start._bufferIndex;
  const endIndex = token.end._index;
  const endBufferIndex = token.end._bufferIndex;
  let view;
  if (startIndex === endIndex) {
    view = [chunks[startIndex].slice(startBufferIndex, endBufferIndex)];
  } else {
    view = chunks.slice(startIndex, endIndex);
    if (startBufferIndex > -1) {
      const head = view[0];
      if (typeof head === "string") view[0] = head.slice(startBufferIndex);
      else view.shift();
    }
    if (endBufferIndex > 0) view.push(chunks[endIndex].slice(0, endBufferIndex));
  }
  return view;
}

/** micromark's serializeChunks (create-tokenizer.js, 4.0.3): the string of `chunks`. */
function serializeChunks(chunks, expandTabs) {
  let index = -1;
  const result = [];
  let atTab;
  while (++index < chunks.length) {
    const chunk = chunks[index];
    let value;
    if (typeof chunk === "string") value = chunk;
    else {
      switch (chunk) {
        case -5:
          value = "\r";
          break;
        case -4:
          value = "\n";
          break;
        case -3:
          value = "\r\n";
          break;
        case -2:
          value = expandTabs ? " " : "\t";
          break;
        case -1:
          if (!expandTabs && atTab) continue;
          value = " ";
          break;
        default:
          value = String.fromCharCode(chunk);
      }
    }
    atTab = chunk === -2;
    result.push(value);
  }
  return result.join("");
}

// Every chunk of a tokenizer, as its own sliceStream gives a token that spans them all.
const ALL = Object.freeze({ start: Object.freeze({ _index: 0, _bufferIndex: -1 }), end: Object.freeze({ _index: Number.POSITIVE_INFINITY, _bufferIndex: -1 }) });

// A finished tokenizer's own methods, called after its last write: micromark never does (its last chunk read, nothing is written
// to it, skipped in it or asked where it stands), so one that did would be a micromark this was not made for. The parse then
// throws this (parse.mjs reads the file again without letting tokenizers go: the parse as micromark's).
export class FinishedTokenizerUsed extends Error {}
const refuse = () => {
  throw new FinishedTokenizerUsed("micromark-light: a finished tokenizer was used");
};

// `checking`: each event's slices compared with the tokenizer's own before it is let go (agrees, and the unit test): a difference
// thrown.
let checking = false;
// Tokenizer `tokenizer` (its context, which its events and tokens hold) made to hold no more than its parser and a copy of its
// chunks: its slices the same functions of those chunks, every other method of it one that refuses, so that nothing holds what
// micromark made it of (its closures, effects, state and chunks), which the garbage collector then takes.
function finish(tokenizer) {
  const chunks = tokenizer.sliceStream(ALL);
  const sliceStream = (token) => sliceChunks(chunks, token);
  const sliceSerialize = (token, expandTabs) => serializeChunks(sliceChunks(chunks, token), expandTabs);
  if (checking) {
    for (const [, token, context] of tokenizer.events) {
      if (context !== tokenizer) continue;
      const same = JSON.stringify(sliceStream(token)) === JSON.stringify(tokenizer.sliceStream(token))
        && sliceSerialize(token) === tokenizer.sliceSerialize(token) && sliceSerialize(token, true) === tokenizer.sliceSerialize(token, true);
      if (!same) throw new Error(`micromark-light: the slices of a ${token.type} differ`);
    }
  }
  tokenizer.sliceStream = sliceStream;
  tokenizer.sliceSerialize = sliceSerialize;
  tokenizer.write = refuse;
  tokenizer.now = refuse;
  tokenizer.defineSkip = refuse;
}

// A tokenizer let go once it has read its last chunk.
function watched(tokenizer) {
  const write = tokenizer.write;
  tokenizer.write = (slice) => {
    const out = write(slice);
    if (slice.length > 0 && slice[slice.length - 1] === null) finish(tokenizer);
    return out;
  };
  return tokenizer;
}

const KINDS = ["flow", "content", "text", "string"];
const HOOKED = new WeakSet();
let installed = false;
function hook(parser) {
  if (!installed || HOOKED.has(parser)) return;
  HOOKED.add(parser);
  for (const kind of KINDS) {
    const make = parser[kind];
    if (typeof make === "function") parser[kind] = (from) => watched(make(from));
  }
}

const construct = {
  name: "galleryFinishedTokenizers",
  partial: true,
  tokenize(effects, ok, nok) {
    hook(this.parser);
    return nok;
  },
};

/** The syntax extension that has a parse's finished tokenizers let go (above): one of a parse's extensions. */
export const finishedTokenizers = Object.freeze({ flow: Object.freeze({ null: [construct] }) });

// Whether the stand-ins answer as the tokenizers do, on documents of every kind of content micromark reads with tokenizers of
// their own (paragraphs, headings, lists, quotes, tables, code, definitions, tabs, CRLF, references): each finished tokenizer's
// slices of each of its tokens compared before it is let go (checking), the events of the two parses compared token by token.
const SAMPLES = [
  "# T\n\nA *b* **c** [d](e \"f\") `g` <h>\n\n- i\n  - j\n\n> k\n> l\n\n| m | n |\n| - | - |\n| o\tp | q |\n\n```js\nr\n```\n\n[s]: t\n[s]\n",
  "a\r\nb\tc\r\n\r\n1. d\r\n2. e\r\n\r\n\t> f\r\n",
  "x  \ny\\\nz &amp; &#123; ~~w~~ www.example.com\n\nSetext\n===\n",
];
function eventsKey(events) {
  return events.map(([kind, token]) => `${kind} ${token.type} ${token.start.offset}-${token.end.offset} ${token.start._index}.${token.start._bufferIndex}`).join("\n");
}
function agrees() {
  try {
    for (const sample of SAMPLES) {
      const read = (extensions) => {
        const events = postprocess(parse({ extensions }).document().write(preprocess()(sample, undefined, true)));
        return { key: eventsKey(events), slices: events.map(([, token, context]) => context.sliceSerialize(token)).join("\u0000") };
      };
      const own = read([]);
      installed = true;
      checking = true;
      const mine = read([finishedTokenizers]);
      checking = false;
      installed = false;
      if (own.key !== mine.key || own.slices !== mine.slices) return false;
    }
    return true;
  } catch {
    checking = false;
    installed = false;
    return false;
  }
}
const agreed = agrees();
installed = agreed;

/** Whether finished tokenizers are let go (the check above passed on this micromark). */
export const tokenizersLetGo = () => installed;
/** The tests': each finished tokenizer's slices compared with its own as it is let go (a difference thrown). */
export const checkFinished = (on) => {
  checking = Boolean(on);
};
/** The tests': tokenizers let go (on, where the check above passed) or not, to read a file both ways. */
export const letTokenizersGo = (on) => {
  installed = Boolean(on) && agreed;
};
