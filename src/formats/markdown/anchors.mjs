// A heading's anchor as GitHub writes it: what a link
// `a.md#标题` names, so that a link written for GitHub, or by another tool that follows it, finds its heading in Gallery
// too. github-slugger's rule: the heading's text lower case, every character that is no letter, mark or digit (any
// script: Chinese stays), no connector punctuation (_) and no hyphen-minus or space taken out (punctuation, symbols,
// emoji: full-width punctuation too), each space a "-"; a heading whose anchor an earlier one of the document took
// gets "-1", the next "-2", and so on (the count of the anchor first made of the text, as GitHub does). Pure.

const DROPPED = /[^\p{L}\p{M}\p{N}\p{Pc} -]/gu;

/** The anchor of a heading's text, before any count (github-slugger's slug). */
export const slugOf = (text) => String(text ?? "").toLowerCase().replace(DROPPED, "").replace(/ /g, "-");

/** A document's headings' anchors, in order: each of `texts` its anchor, a repeated one counted as GitHub counts it. */
export function anchorsOf(texts) {
  const seen = new Map();
  return texts.map((text) => {
    const first = slugOf(text);
    let anchor = first;
    while (seen.has(anchor)) {
      seen.set(first, seen.get(first) + 1);
      anchor = `${first}-${seen.get(first)}`;
    }
    seen.set(anchor, 0);
    return anchor;
  });
}

/** The text of an mdast heading as GitHub reads it for its anchor: its words and code, no markup, no picture. */
export function headingText(node) {
  if (node.type === "text" || node.type === "inlineCode" || node.type === "inlineMath") return node.value;
  if (node.type === "html" || node.type === "image" || node.type === "imageReference" || node.type === "footnoteReference" || node.type === "break") return "";
  return (node.children ?? []).map(headingText).join("");
}
