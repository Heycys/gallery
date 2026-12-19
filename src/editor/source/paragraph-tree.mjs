import { PARAGRAPH } from "../components/kit.mjs";

// A nonempty, literal run of text inside a paragraph in the generated Markdown view. Nothing which
// changes HTML tokenization, whitespace handling, or even the line count. Any doubt -> parse as usual.
export function paragraphTree(document, blocks, source, result) {
  if (!document || source === result) return null;
  const delta = result.length - source.length;
  if (Math.abs(delta) > 4096) return null;
  let at = 0;
  const n = Math.min(source.length, result.length);
  while (at < n && source.charCodeAt(at) === result.charCodeAt(at)) at++;
  const host = blocks.find((b) => b.innerStart <= at && at <= b.innerEnd)?.node;
  if (host?.tagName !== PARAGRAPH.tag || host.parentNode?.tagName !== "main") return null;
  const target = host.childNodes.find((node) => node.nodeName === "#text" && node.sourceCodeLocation?.startOffset <= at && at <= node.sourceCodeLocation.endOffset);
  if (!target) return null;
  const { startOffset: start, endOffset: end, startLine } = target.sourceCodeLocation;
  if (end + delta < at || end - start > 16384 || source[start - 1] !== ">" || source[end] !== "<") return null;
  if (source.slice(end) !== result.slice(end + delta)) return null;
  const value = result.slice(start, end + delta);
  if (!value.trim() || !target.value.trim() || target.value !== source.slice(start, end) || /[<&\r\n\u0000]/.test(value + target.value)) return null;

  // A scan may still be read by another request. Copy the tree and the locations after the edit, keeping
  // the old parent pointers and the former scan intact. Only columns on this line change.
  function shifted(loc) {
    if (!loc || !delta || loc.endOffset < end) return loc;
    const out = { ...loc };
    if (loc.startOffset >= end) {
      out.startOffset += delta;
      if (loc.startLine === startLine) out.startCol += delta;
    }
    out.endOffset += delta;
    if (loc.endLine === startLine) out.endCol += delta;
    if (loc.startTag) out.startTag = shifted(loc.startTag);
    if (loc.endTag) out.endTag = shifted(loc.endTag);
    if (loc.attrs) {
      if (out.startTag) out.attrs = out.startTag.attrs;
      else {
        out.attrs = Object.create(null);
        for (const name in loc.attrs) out.attrs[name] = shifted(loc.attrs[name]);
      }
    }
    return out;
  }

  let safe = true;
  function copy(node, parent, depth) {
    if (node.content || depth > 128) {
      safe = false;
      return null;
    }
    const out = { ...node };
    if (parent) out.parentNode = parent;
    if (node === target) out.value = value;
    if (node.sourceCodeLocation) out.sourceCodeLocation = shifted(node.sourceCodeLocation);
    if (node.childNodes) out.childNodes = node.childNodes.map((child) => copy(child, out, depth + 1));
    return out;
  }
  const made = copy(document, null, 0);
  return safe ? made : null;
}
