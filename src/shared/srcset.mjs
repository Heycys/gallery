// The addresses of a srcset, read as the HTML standard reads one: for what a document loads of its folder
// (src/render/asset-references.mjs) and for the addresses a move writes again (src/server/folder-relink.mjs).

const isBlank = (value, at) => {
  const code = value.charCodeAt(at);
  return code === 32 || (code >= 9 && code <= 13 && code !== 11); // (ASCII white space alone: a U+3000 is a character of a name)
};

/**
 * The candidates of a srcset: an address runs to the next white space, its commas and all (a data: URL's among them), and the
 * commas it ends in end the candidate; one with none runs on over its descriptors to the next comma outside parentheses.
 * { url, start (its place in `value`), descriptor, size (its width by a "w" descriptor, else its density, 1 when it gives
 * none), wide (a width) }.
 */
export function srcsetCandidates(value) {
  const candidates = [];
  let at = 0;
  while (at < value.length) {
    while (at < value.length && (value[at] === "," || isBlank(value, at))) at++;
    if (at >= value.length) break;
    const start = at;
    let end = at;
    while (end < value.length && !isBlank(value, end)) end++;
    let stop = end;
    let descriptor = "";
    if (value[end - 1] === ",") {
      while (value[stop - 1] === ",") stop--;
      at = end;
    } else {
      let close = end;
      for (let depth = 0; close < value.length && (value[close] !== "," || depth > 0); close++) {
        if (value[close] === "(") depth++;
        else if (value[close] === ")") depth--;
      }
      descriptor = value.slice(end, close).trim();
      at = close + 1;
    }
    const size = descriptor.split(/\s+/).find((part) => /^\d*\.?\d+[wx]$/i.test(part));
    candidates.push({ url: value.slice(start, stop), start, descriptor, size: size ? parseFloat(size) : 1, wide: /w$/i.test(size ?? "") });
  }
  return candidates;
}
