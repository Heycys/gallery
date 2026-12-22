// What of a visual block's HTML, CSS and SVG Gallery shows (docs/render.md "A visual block's sanitizer"): one allowlist, which
// the sanitizer (./safe.mjs) keeps a block's markup to on the page and `gallery check`'s report (./report.mjs) reads by. What is
// not named here is not kept, and what is taken out is said (safe.mjs `dropped`), never dropped silently. Stricter than the
// static charts' list it started from (src/render/kit/chart-frames/allowed.js, which it does not change): no <use>, <image>,
// filters or data-* attributes, no href but a link's, an inline style kept declaration by declaration (./css.mjs). Pure data
// and pure functions: the kit bundles it, the editor's pages may import it as it is, and the server's report reads it too.

/** The HTML elements a visual block keeps (lowercase local names). */
export const HTML_TAGS = new Set([
  "div", "span", "p", "br", "hr", "wbr", "b", "strong", "i", "em", "s", "u", "del", "ins", "mark", "small", "sub", "sup", "code", "kbd",
  "samp", "var", "q", "cite", "dfn", "bdi", "bdo", "ruby", "rt", "rp", "pre", "blockquote", "ul", "ol", "li", "dl", "dt", "dd",
  "h1", "h2", "h3", "h4", "h5", "h6", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "colgroup", "col",
  "figure", "figcaption", "section", "article", "header", "footer", "aside", "details", "summary", "a", "img", "abbr", "time",
]);

/** The SVG elements a visual block keeps (lowercase local names: clipPath is "clippath"). */
export const SVG_TAGS = new Set([
  "svg", "g", "path", "line", "rect", "circle", "ellipse", "polyline", "polygon", "text", "tspan", "defs", "lineargradient",
  "radialgradient", "stop", "clippath", "mask", "marker", "pattern",
]);

/**
 * The HTML elements taken out with all they hold (lowercase local names): what runs, loads, takes input, holds markup of
 * another kind or is a document's own (<style> is read apart: its rules kept by ./css.mjs). An element in neither this list
 * nor HTML_TAGS (<center>, <font>, <main>, <nav>, <card>, <progress>, <label>) is taken off and what it holds kept, each child
 * held to the lists in its turn.
 */
const DROPPED_HTML = new Set([
  "script", "iframe", "frame", "frameset", "object", "embed", "applet", "portal", "fencedframe", "form", "input", "button",
  "select", "textarea", "option", "optgroup", "datalist", "output", "template", "slot", "noscript", "noembed", "noframes",
  "canvas", "audio", "video", "source", "track", "math", "dialog", "link", "meta", "base", "title", "head", "plaintext", "xmp",
  "param", "keygen", "marquee", "picture", "map", "area", "search", "selectedcontent",
]);
/**
 * The SVG elements taken out with all they hold (lowercase local names): what loads, runs, animates, filters, holds HTML, or
 * says nothing a reader sees. Another SVG element not in SVG_TAGS (an <a>, a <symbol>'s kin) is taken off, what it holds kept.
 */
const DROPPED_SVG = new Set([
  "script", "foreignobject", "title", "desc", "metadata", "use", "image", "symbol", "switch", "view", "cursor", "font",
  "font-face", "animate", "animatemotion", "animatetransform", "animatecolor", "set", "mpath", "discard", "filter", "textpath",
  "iframe", "video", "audio", "canvas", "handler", "listener", "prefetch", "tref",
]);
/** Whether element `tag` (lowercase local name) of the namespace `svg` says is taken out with all it holds. */
export const droppedTag = (tag, svg) => (svg ? DROPPED_SVG.has(tag) || /^fe[a-z]+$/.test(tag) : DROPPED_HTML.has(tag));

// Attributes. Names lowercase, as the sanitizer compares them (an SVG element's viewBox is "viewbox").
const words = (text) => new Set(text.split(/\s+/).filter(Boolean));

/** On any element: identity, words for a reader, and what the sanitizer rewrites (id, class, style). */
const ANY = words("id class style title lang dir role hidden xml:lang xml:space xmlns xmlns:xlink");
/** On an HTML element, besides ANY and aria-*. */
const HTML_ANY = words("width height align valign");
/** On an HTML element of a kind, besides. */
const HTML_OF = {
  a: words("href rel"),
  img: words("src alt loading decoding"),
  td: words("colspan rowspan headers abbr scope"),
  th: words("colspan rowspan headers abbr scope"),
  col: words("span"),
  colgroup: words("span"),
  details: words("open"),
  ol: words("start reversed type"),
  ul: words("type"),
  li: words("value type"),
  time: words("datetime"),
  bdo: words("dir"),
};
/**
 * On an SVG element, besides ANY and aria-*: its presentation attributes (CSS's properties written as attributes, read as CSS
 * values: ./safe.mjs holds their values to the functions CSS may use) and its geometry and structure. Not the charts' cursor,
 * filter, font-family, href, xlink:href, tabindex or focusable, nor a text path's or a filter primitive's.
 */
const SVG_ANY = words(`
alignment-baseline baseline-shift clip clip-path clip-rule color color-interpolation color-rendering direction display
dominant-baseline fill fill-opacity fill-rule flood-color flood-opacity font-size font-size-adjust font-stretch font-style
font-variant font-weight glyph-orientation-horizontal glyph-orientation-vertical image-rendering kerning letter-spacing
lighting-color marker-end marker-mid marker-start mask mask-type opacity overflow paint-order pointer-events shape-rendering
stop-color stop-opacity stroke stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit
stroke-opacity stroke-width text-anchor text-decoration text-overflow text-rendering transform transform-box
transform-origin unicode-bidi vector-effect visibility white-space word-spacing writing-mode mix-blend-mode isolation
width height x y x1 x2 y1 y2 cx cy r rx ry fx fy fr d points viewbox preserveaspectratio pathlength dx dy rotate textlength
lengthadjust offset gradientunits gradienttransform spreadmethod patternunits patterncontentunits patterntransform
markerwidth markerheight refx refy orient markerunits clippathunits maskunits maskcontentunits version baseprofile
`);

/** The attributes whose value names ids of the same block (each prefixed with the block's own). */
export const ID_LISTS = new Set(["aria-labelledby", "aria-describedby", "aria-controls", "aria-owns", "aria-flowto", "aria-activedescendant", "aria-details", "aria-errormessage", "headers"]);

/** The attributes whose value is words for a reader, kept as they are written (no address, no CSS in them). */
const WORDS = words("title alt lang dir role xml:lang xml:space xmlns xmlns:xlink abbr datetime rel loading decoding scope type open reversed hidden");

/** Whether attribute `name` (lowercase) may stand on element `tag` (lowercase) of the namespace `svg` says. */
export function attributeOk(tag, name, svg) {
  if (ANY.has(name) || /^aria-[a-z-]+$/.test(name)) return true;
  if (svg) return SVG_ANY.has(name);
  return HTML_ANY.has(name) || Boolean(HTML_OF[tag]?.has(name));
}

/** Whether an attribute (lowercase name, an allowed one) is words for a reader, its value kept as it is. */
export const wordsAttribute = (name) => WORDS.has(name) || (/^aria-[a-z-]+$/.test(name) && !ID_LISTS.has(name));

/**
 * Gallery's own class names, never kept from a block: the kit's and the editor's (doc-, ge-), the old prefix's (report-),
 * Gallery's custom pages' (gallery-) and KaTeX's (katex…), so that nothing the editor or the kit looks up by a class finds a
 * block's element for one of its own. A root <figure class="doc-figure"> is the one exception (./safe.mjs: its classes made
 * the drawing's own, doc-visual-figure).
 */
export const OWN_CLASS = /^(?:doc-|ge-|gallery-|report-|katex)/;

// Addresses.

/** An attribute's address as a browser reads it: ASCII whitespace and controls anywhere in it taken out (java\tscript: is javascript:). */
export const addressOf = (value) => String(value).replace(/[\u0000-\u0020\u007f]+/g, "");
/** The scheme an address names, lowercase, or "" for none (a path, a #place, //host…). */
export function schemeOf(value) {
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(addressOf(value));
  return match ? match[1].toLowerCase() : "";
}
/** The schemes a link of a block may have (none: a path of the folder, or #a place in the block). */
export const LINK_SCHEMES = new Set(["http", "https", "mailto"]);
/** A picture of a block's own: a data: address of a picture, nothing that loads. */
export const PICTURE = /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]/i;
/** A place in the same block: #id. */
export const LOCAL_HREF = /^#[\w.:-]+$/;
/** A place in the same block in an SVG attribute, url(#id), the function's name in any case, as CSS reads it. */
export const URL_REF = /url\(\s*(["']?)#([\w.:-]+)\1\s*\)/gi;

// CSS (./css.mjs reads a declaration and asks these).

/** The functions a CSS value may use (lowercase), and the families of them. url(), image-set(), attr(), env(), element() are not. */
const FUNCTIONS = words(`
var calc min max clamp rgb rgba hsl hsla hwb lab lch oklab oklch color color-mix light-dark linear-gradient radial-gradient
conic-gradient repeating-linear-gradient repeating-radial-gradient repeating-conic-gradient repeat minmax fit-content matrix
matrix3d perspective
`);
/** Whether `name` (a CSS function's, any case) may stand in a value. */
export const functionOk = (name) => {
  const lower = name.toLowerCase();
  return FUNCTIONS.has(lower) || /^(?:translate|rotate|scale|skew)(?:x|y|z|3d)?$/.test(lower);
};

/** The CSS properties a declaration may set (lowercase): exactly these, or one PREFIXES starts. */
const PROPERTIES = words(`
display order box-sizing width height aspect-ratio position top right bottom left z-index gap row-gap column-gap
color background background-color background-image background-size background-position background-repeat background-clip
background-origin box-shadow opacity transform transform-origin visibility object-fit object-position
font-size font-weight font-style font-variant-numeric line-height letter-spacing word-spacing text-align text-indent
text-transform text-wrap white-space word-break overflow-wrap text-overflow vertical-align list-style list-style-type
list-style-position border-collapse border-spacing table-layout text-anchor dominant-baseline content
`);
const PREFIXES = ["flex", "grid", "align-", "justify-", "place-", "min-", "max-", "margin", "padding", "overflow", "inset", "border", "outline", "text-decoration", "fill", "stroke", "stop-"];
/** Whether a declaration may set CSS property `name` (lowercase; a custom property --name is). */
export const propertyOk = (name) => /^--[\w-]+$/.test(name) || PROPERTIES.has(name) || PREFIXES.some((prefix) => name.startsWith(prefix));

/**
 * What a rule on the block itself may set (:root, html, body or :host written alone, made the drawing's frame: ./css.mjs):
 * its colors, words and inner spacing, and custom properties. Not what moves its box or paints past it (margins, a
 * position, a transform, a shadow, an outline, its size, how it shows), for the frame's containment holds what is inside
 * it, not the frame itself.
 */
const ROOT_PROPERTIES = words(`
color background background-color background-image background-size background-position background-repeat font-size
font-weight font-style font-variant-numeric line-height letter-spacing word-spacing text-align text-transform white-space
word-break overflow-wrap opacity
`);
const ROOT_PREFIXES = ["padding", "border", "text-decoration"];
/** Whether a rule on the block itself may set property `name` (lowercase). Not border-image: its outset paints past the box. */
export const rootPropertyOk = (name) => /^--[\w-]+$/.test(name) || ROOT_PROPERTIES.has(name) || (ROOT_PREFIXES.some((prefix) => name.startsWith(prefix)) && !name.startsWith("border-image"));

/** position's values a block may use (not fixed or sticky: nothing of it holds to the window). */
export const POSITIONS = new Set(["static", "relative", "absolute"]);
/** The highest z-index a block may use (its frame is a stacking context of its own besides). */
export const Z_MOST = 10;

/**
 * The characters a CSS value may hold: ASCII letters and digits, whitespace, # % . , ( ) - + * / and _ (an ident's). Never a
 * quote, a backslash (an escape), a comment, <, @, ;, braces or !: what could make one value more than one, an address, or
 * end the <style> it is written in.
 */
export const VALUE_CHARACTERS = /^[A-Za-z0-9\s#%.,()+*/_-]*$/;
/**
 * The characters a selector may hold: letters and digits (any script's), whitespace, - _ . # > + ~ : * , ( ) [ ] = " ' ^ $ |.
 * No backslash, braces, ;, @, <, /, & or !.
 */
export const SELECTOR_CHARACTERS = /^[\p{L}\p{N}\s_.#>+~:*,()[\]="'^$|-]*$/u;
/** The characters an @media, @supports or @container condition may hold. */
export const CONDITION_CHARACTERS = /^[A-Za-z0-9\s():,.%#*+<>=_/-]*$/;

/** The at-rules whose rules a block's style keeps (each held to these lists in its turn). @charset is read past, said of nowhere. */
export const AT_RULES = new Set(["media", "supports", "container"]);
