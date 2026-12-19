import fs from "node:fs";
import { DATABASE_CLASS, ICONS_CLASS, databaseParts, optionIcons, readDatabase } from "../shared/database.mjs";
import { iconKind } from "../shared/emoji/icon-value.mjs";
import { escapeAttribute, escapeText } from "../shared/escape.mjs";
import { hasClass, walk } from "../shared/html-tree.mjs";
import { mediaTypeOf } from "../shared/media.mjs";
import { needPlace } from "../core/documents/place.mjs";
import { PURPOSE, resolveResource } from "../core/resources.mjs";
import { diskFiles } from "../shared/disk-files.mjs";
import { emojiDataUrl, glyphSvg } from "./emoji.mjs";
import { readResource, servedUrl } from "./media-ref.mjs";
import { parseReport } from "./report-tree.mjs";

// A database's option icons (the `icon` of an option of its JSON: src/shared/database.mjs) as the preview and an
// offline file show them, as the page's icon is shown (emoji.mjs embedIcon): the kit draws a board's column head
// from the JSON in the browser, where neither the emoji pack, the icon sets nor the document's folder are at hand,
// so the page carries a picture of each icon its databases' options say, in an element of their own straight in
// each database after its parts (ICONS_CLASS, hidden), a span a value (data-icon), which the kit takes its
// pictures from:
//   an emoji        its Twemoji image, a data: URL; one the pack lacks stays the emoji (the kit's emoji font)
//   an icon of the  its SVG inline, in the color the kit's database.css gives it by its value (currentColor)
//   图标 tab (glyph)
//   an image        the preview: where the server serves the document's folder; an export: a data: URL
// A value of none of these kinds, or an image whose file is not there, has no picture: its column shows the
// default mark. None of it is the file's: the page editor writes a database's parts alone, and an import of an
// export takes the element out again (src/transfer/own-report.mjs undoExport).

// A picture of an icon's value as markup, or null.
function pictureOf(value, { place, mode }) {
  const kind = iconKind(value);
  if (kind === "emoji") {
    const url = emojiDataUrl(value);
    return url ? `<img alt="${escapeAttribute(value)}" src="${url}">` : escapeText(value);
  }
  if (kind === "glyph") return glyphSvg(value);
  if (kind !== "image") return null;
  const file = resolveResource(place, value, PURPOSE.icon, diskFiles).path;
  if (!file || !fs.existsSync(file)) return null;
  // The preview's with the value as written (data-ge-src, as images.mjs marks every picture it serves): a local folder's page
  // shows no picture so marked again as one of its files (src/server/folder-view.mjs servedView); a view copy takes it off.
  if (mode === "preview") return `<img src="${escapeAttribute(servedUrl("asset", place, value, PURPOSE.icon))}" data-ge-src="${escapeAttribute(value)}" alt="">`;
  const bytes = readResource(place, value, PURPOSE.icon);
  return bytes && `<img src="data:${mediaTypeOf(value)};base64,${bytes.toString("base64")}" alt="">`;
}

// Whether database `node` carries its pictures already (a local folder's Gallery document's page, whose own place made them
// before the pipeline's stand-in place could: report-html.mjs showOwnFiles), which a second element would only repeat.
const carries = (node) => (node.childNodes ?? []).some((child) => child.tagName === "div" && hasClass(child, ICONS_CLASS));

/**
 * The report's HTML with each database's option icons carried as pictures (above). mode "preview": an image where
 * the server serves the document's folder; "export": every image a data: URL. `place`: the document's
 * (src/core/documents/place.mjs: an error without one). A database that carries them already is left as it is.
 */
export function embedDatabaseIcons(html, { place, mode = "export" }) {
  needPlace(place, "embedDatabaseIcons");
  if (!html.includes(DATABASE_CLASS) || !html.includes('"icon"')) return html;
  const edits = [];
  const made = new Map(); // a value's picture, made once for the page
  walk(parseReport(html), (node) => {
    if (node.tagName !== "div" || !hasClass(node, DATABASE_CLASS) || !node.sourceCodeLocation?.endTag || carries(node)) return;
    const parts = databaseParts(node);
    if (!parts.json?.includes('"icon"')) return;
    const { columns } = readDatabase({ json: parts.json, header: parts.header, rows: parts.rows, links: parts.links, problems: parts.problems });
    const pictures = optionIcons(columns).map((value) => {
      if (!made.has(value)) made.set(value, pictureOf(value, { place, mode }));
      const shown = made.get(value);
      return shown ? `<span data-icon="${escapeAttribute(value)}">${shown}</span>` : "";
    }).join("");
    if (pictures) edits.push([node.sourceCodeLocation.endTag.startOffset, `<div class="${ICONS_CLASS}" hidden>${pictures}</div>`]);
  }, { inTemplates: false });
  return edits.sort(([a], [b]) => b - a).reduce((text, [at, put]) => `${text.slice(0, at)}${put}${text.slice(at)}`, html);
}
