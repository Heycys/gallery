// What of a static chart's drawing comes back to the trusted page (docs/render.md "Charts on the trusted page"): one list, which the render frame (chart-frame/runtime.js) checks a
// drawing against before it sends it (an element or an attribute outside it, or a value valueOk says no to, makes the chart
// live: drawn in a frame of its own, never shown with a part silently dropped) and the page's sanitizer (./render.js) keeps a drawing to. An
// allowlist: what is not named here is not kept. The trusted page's policy runs none of the document's code whatever
// this lets through; the list keeps the page's DOM free of what Gallery's own code could stumble on (an id that shadows
// a global, the editor's and the kit's attributes, a nested chart, an address that loads anything).

/** The SVG elements a static chart's drawing may hold (lowercase: the sanitizer compares localName lowercased). */
export const SVG_TAGS = new Set([
  "svg", "g", "path", "line", "rect", "circle", "ellipse", "polyline", "polygon", "text", "tspan", "textpath", "title", "desc",
  "defs", "marker", "clippath", "lineargradient", "radialgradient", "stop", "pattern", "mask", "use", "symbol", "image",
  "filter", "feblend", "fecolormatrix", "fecomponenttransfer", "fecomposite", "fedropshadow", "feflood", "fefunca", "fefuncb",
  "fefuncg", "fefuncr", "fegaussianblur", "femerge", "femergenode", "femorphology", "feoffset", "fetile",
]);

/** The HTML elements a static chart's drawing may hold (a legend, a table of values, a label beside its SVG). */
export const HTML_TAGS = new Set([
  "div", "span", "p", "b", "strong", "i", "em", "small", "sub", "sup", "br", "hr", "ul", "ol", "li", "code", "mark", "s", "u", "abbr",
  "table", "caption", "colgroup", "col", "thead", "tbody", "tfoot", "tr", "th", "td", "button", "label",
]);

// SVG's presentation attributes (SVG 1.1 and 2, CSS's properties written as attributes: `color` among them, which d3's
// axes read as currentColor), its geometry and structure, the filter primitives', and HTML's few a static drawing uses.
const NAMES = `
alignment-baseline baseline-shift clip clip-path clip-rule color color-interpolation color-interpolation-filters
color-rendering cursor direction display dominant-baseline fill fill-opacity fill-rule filter flood-color flood-opacity
font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-orientation-horizontal
glyph-orientation-vertical image-rendering kerning letter-spacing lighting-color marker-end marker-mid marker-start mask
mask-type opacity overflow paint-order pointer-events shape-rendering stop-color stop-opacity stroke stroke-dasharray
stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration
text-overflow text-rendering transform transform-box transform-origin unicode-bidi vector-effect visibility white-space
word-spacing writing-mode mix-blend-mode isolation
id class style lang xml:lang xml:space tabindex role focusable xmlns xmlns:xlink version
width height x y x1 x2 y1 y2 cx cy r rx ry fx fy fr d points viewbox preserveaspectratio pathlength
dx dy rotate textlength lengthadjust startoffset method spacing side
offset gradientunits gradienttransform spreadmethod patternunits patterncontentunits patterntransform
markerwidth markerheight refx refy orient markerunits clippathunits maskunits maskcontentunits href xlink:href
filterunits primitiveunits in in2 result stddeviation mode operator k1 k2 k3 k4 values type tablevalues slope intercept
amplitude exponent radius
colspan rowspan scope headers title dir hidden span align valign abbr
`;
/** The attributes kept (lowercase), besides aria-* and data-* other than Gallery's own (ATTRIBUTE_OK). */
export const ATTRIBUTES = new Set(NAMES.split(/\s+/).filter(Boolean));
/** Gallery's own data attributes (the kit's, the editor's and its blocks' identity, the old prefix's): never kept from a drawing. */
const OWN_DATA = /^data-(?:(?:doc|ge|report|gallery)-|block-id$)/;
/** Whether attribute `name` (lowercase) may stand on an element of a drawing. */
export const attributeOk = (name) => ATTRIBUTES.has(name) || /^aria-[a-z-]+$/.test(name) || (/^data-[a-z0-9_.-]+$/.test(name) && !OWN_DATA.test(name));

/** A place in the same drawing in an attribute or a style, url(#id) (its id prefixed with the chart's on the page): the
 * function's name in any case, as CSS reads it (URL(#shade) is as much a place in the drawing as url(#shade)). */
export const URL_REF = /url\(\s*(["']?)#([\w.:-]+)\1\s*\)/gi;
/** An address in an attribute or a style that points anywhere but at a place in the same drawing (what is left once every
 * URL_REF is taken out of the value), in any case. */
export const ELSEWHERE = /url\(|expression\(|@import|javascript:|image-set\(|-webkit-image-set\(|\\/i;
/** An href to a place in the same drawing (#id: its id prefixed with the chart's on the page). */
export const LOCAL_HREF = /^#[\w.:-]+$/;
/** An image's own picture: a data: address of a picture, nothing that loads. */
export const PICTURE = /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]/i;
/** The attributes whose value names ids of the same drawing (each prefixed with the chart's own). */
export const ID_LISTS = new Set(["aria-labelledby", "aria-describedby", "aria-controls", "aria-owns", "aria-flowto", "aria-activedescendant", "headers"]);
/**
 * Whether an attribute the list keeps (`name` lowercase, attributeOk's) of a drawing's element `tag` (lowercase) keeps its
 * `value` on the page: an href only to a place in the same drawing (an <image>'s a data: picture too), an id or a list of ids
 * any (prefixed), any other value no address but such places. The one rule of a value both sides go by: the render frame
 * (chart-frame/runtime.js) makes a chart live whose drawing has a value it says no to (never shown with that attribute
 * dropped), and the page's sanitizer (./render.js) drops one, whatever a frame sent.
 */
export function valueOk(tag, name, value) {
  const text = String(value);
  if (name === "href" || name === "xlink:href") return LOCAL_HREF.test(text.trim()) || (tag === "image" && PICTURE.test(text.trim()));
  if (name === "id" || ID_LISTS.has(name)) return true;
  return !ELSEWHERE.test(text.replace(URL_REF, ""));
}
