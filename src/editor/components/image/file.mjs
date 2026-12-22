import { escapeMarkup } from "../../../shared/escape.mjs";
import { PICTURE_SPAN, SPAN } from "../../../shared/media.mjs";
import { refs } from "../../../shared/document-refs.mjs";
import { emptyFigure } from "../media/write.mjs";

// A crop as written: four numbers, x y width height, in % of the original.
const CROP = /^\d{1,3}(\.\d{1,3})?( \d{1,3}(\.\d{1,3})?){3}$/;

// 图片 in report.html (the server's, source/): a new image is written as the kit writes one,
// <figure class="doc-image"> holding its picture <img src="assets/<file>" alt=""> and its caption
// <figcaption> (empty while there is none), each on a line of its own; its side a class, its width
// --doc-span in its style attribute. A cropped one's picture says the picture it was cropped from
// and what of it is kept (data-original, data-crop: 裁剪图片 starts from them again). Its alt the
// words the picture stands for, where it has any (one an Agent wrote, cut or copied and made anew).

const empty = (node) => node.src === "" && node.caption === "" && node.span === undefined && node.original === undefined && node.classes === undefined;
const share = (value) => typeof value === "number" && Number.isFinite(value) && value >= PICTURE_SPAN.min && value <= PICTURE_SPAN.max;
const words = (value) => typeof value === "string" && value.trim() !== "" && value.length <= 1000 && !/[\u0000-\u001f]/.test(value);

// A document whose format names pictures otherwise (a local folder's Markdown, stage P2c: `pictures`, its test of an
// address, editor/formats.mjs) takes its picture's address as its file writes it (a path from the .md, a web address
// kept as one), and an embed of Obsidian's (`wiki`: data-md-wiki, ![[name]]); any other, a file of its folder alone, by
// its place's rule (shared/document-refs.mjs: the old layout's assets/<file>, a folder's path from the document, 2a). The
// picture a cropped one was cropped from (data-original) the same (a Markdown page's crop, 052-md-image: the file's note).
export default {
  image: {
    // One left empty (the page editor's placeholder, 添加图片): an empty figure, shown to no reader.
    check: (node, { validLeaf, pictures = null }) => empty(node) || (refs().file(node.src, "picture") || (typeof node.src === "string" && Boolean(pictures?.(node.src)))) && typeof node.caption === "string"
      && (node.caption === "" || validLeaf({ tag: "figcaption" }, node.caption)) && (node.span === undefined || share(node.span))
      && (node.original === undefined || ((refs().file(node.original, "picture") || (typeof node.original === "string" && Boolean(pictures?.(node.original)))) && typeof node.crop === "string" && CROP.test(node.crop)))
      && (node.alt === undefined || words(node.alt)) && (node.wiki === undefined || (node.wiki === true && Boolean(pictures))),
    write(node, w) {
      if (empty(node)) return emptyFigure("image", w);
      const classes = ["doc-image", ...(node.classes ?? [])].join(" ");
      const style = node.span === undefined ? "" : ` style="${SPAN}: ${Math.round(node.span * 1000) / 1000}"`;
      const cropped = node.original === undefined ? "" : ` data-original="${escapeMarkup(node.original)}" data-crop="${node.crop}"`;
      const wiki = node.wiki === true ? ' data-md-wiki=""' : "";
      return w.block(`<figure class="${classes}"${style}${w.id}>`, [`<img src="${escapeMarkup(node.src)}" alt="${escapeMarkup(node.alt ?? "")}"${cropped}${wiki}>`, `<figcaption>${node.caption}</figcaption>`], "</figure>");
    },
  },
};
