import { blockQuote, sourceQuote } from "../../../formats/markdown/lines.mjs";
import { embedEnvelope, embedMessage, quoteShapeProblems } from "../../../shared/embed.mjs";

// The first protocol's page (docs/folders.md "The embed's messages", gallery/embed v1: src/shared/embed.mjs), as it was before the
// second came: a host that opens with v1's init is spoken to in v1, word for word. Of the host's window alone (./transport.mjs
// frame), of the panel's id alone:
//   init     the snapshot and version the host means checked against the page's (another: problem, nothing shown), the view
//            it wants (another: the page loads the panel's other view, where the reader is, and says ready there), the place;
//   reveal   a line, a heading (its words or its anchor) or an offset of the source brought into view and marked a moment;
//   dispose  the page emptied, its listeners gone, nothing said any more;
//   place    where the reader is, as they scroll (at most every 200 ms) and after a reveal or an init's place;
//   quote    what the reader selected, as it settles: in the rendered view by whole lines of the blocks it spans (the header's
//            title and front matter, those of the source they show), in the source view by the lines it touches; null once
//            nothing is selected; never where the page's features offer no quote (the server's: a panel of v1's offers one);
//   problem  why the page shows nothing (the page of a problem says it as it is asked).

const PLACE_EVERY = 200;
const QUOTE_SETTLE = 250;

/**
 * The page speaking v1 over `transport` (./transport.mjs, a frame's) of `view` (./view.mjs) and `config`: { take(data) (a message the
 * transport let through), ready() (the page's ready said of itself: a view loaded for an init), dispose() }.
 */
export function startV1({ config, view, transport }) {
  let disposed = false;
  const post = (type, fields) => {
    if (!view.framed || disposed) return;
    transport.post(embedEnvelope(type, config.panel, fields));
  };

  // The page of a problem, in its words: nothing of the snapshot left in it.
  const showProblem = (reason) => {
    const words = config.words ?? {};
    const box = document.createElement("main");
    box.className = "embed-problem";
    const line = document.createElement("p");
    line.textContent = words[reason] ?? words.missing ?? reason;
    box.append(line);
    document.body.replaceChildren(box);
    view.show();
  };

  let placeTimer = 0;
  let lastPlace = "";
  const sayPlace = () => {
    placeTimer = 0;
    const place = view.placeNow();
    if (!place) return;
    const said = JSON.stringify(place);
    if (said === lastPlace) return;
    lastPlace = said;
    post("place", { place });
  };
  const placeSoon = () => {
    if (!placeTimer && view.shown && !disposed) placeTimer = window.setTimeout(sayPlace, PLACE_EVERY);
  };

  let quoteTimer = 0;
  let lastQuote = "null";
  const quotes = Array.isArray(config.features) && config.features.includes("quote");
  const sayQuote = () => {
    quoteTimer = 0;
    if (disposed || !view.shown || !quotes) return;
    const range = view.selection();
    let quote = null;
    if (range) {
      try {
        if (view.sourceView) {
          const parts = view.sourceParts(range);
          quote = parts ? sourceQuote(view.md, parts.start, parts.end, { artifact: config.artifact, starts: view.startsOf() }) : null;
        } else {
          const parts = view.renderedParts(range);
          quote = parts ? blockQuote(view.md, parts.spans, { artifact: config.artifact, words: parts.words, starts: view.startsOf() }) : null;
        }
      } catch {
        quote = null;
      }
      if (quote && quoteShapeProblems(quote).length) quote = null;
    }
    const said = JSON.stringify(quote);
    if (said === lastQuote) return;
    lastQuote = said;
    post("quote", { quote });
  };

  const ready = () => {
    view.show();
    post("ready", { version: { id: config.artifact?.id ?? "", sha256: config.artifact?.sha256 ?? "" }, snapshot: config.snapshot, view: config.view, lines: config.count ?? 1 });
    lastPlace = "";
    sayPlace();
  };
  const apply = (place) => {
    if (!place) return;
    // A place of the other view: its line is the source's either way.
    view.goTo(place.line, place.top ?? 0);
  };

  function take(data) {
    if (disposed) return;
    const message = embedMessage(data, "host");
    if (!message || message.panel !== config.panel) return;
    if (message.type === "dispose") {
      dispose();
      return;
    }
    if (config.problem) {
      post("problem", { reason: config.problem });
      return;
    }
    if (message.type === "init") {
      if (message.snapshot !== config.snapshot) {
        showProblem("missing");
        post("problem", { reason: "missing" });
        return;
      }
      if (message.sha256 && message.sha256 !== config.artifact?.sha256) {
        config.problem = "digest";
        showProblem("digest");
        post("problem", { reason: "digest" });
        return;
      }
      const wanted = message.view;
      if (wanted && wanted !== config.view && !(config.fallback && wanted === "rendered")) {
        // The other view, where the reader is (or where the host says), which says ready itself.
        const place = message.place ?? view.placeNow();
        const hash = place ? `#embed-ready&line=${place.line}&top=${place.top ?? 0}` : "#embed-ready";
        location.replace(`${config.base}${wanted}${hash}`);
        return;
      }
      ready();
      if (message.place) {
        apply(message.place);
        lastPlace = "";
        sayPlace();
      }
      return;
    }
    if (message.type === "reveal" && view.shown) {
      const line = message.line ?? (message.offset !== undefined ? view.offsetLine(message.offset) : view.headingLine(message.heading));
      const element = line ? view.goTo(line, 48) : null;
      if (element) view.mark(element);
      lastPlace = "";
      sayPlace();
    }
  }

  function dispose() {
    disposed = true;
    window.clearTimeout(placeTimer);
    window.clearTimeout(quoteTimer);
    transport.close();
    view.dispose();
  }

  view.listen(window, "scroll", placeSoon, { passive: true });
  view.listen(window, "resize", placeSoon, { passive: true });
  view.listen(document, "selectionchange", () => {
    window.clearTimeout(quoteTimer);
    quoteTimer = window.setTimeout(sayQuote, QUOTE_SETTLE);
  });

  return { take, ready, dispose };
}
