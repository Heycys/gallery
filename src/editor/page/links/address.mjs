import { fileKindOf } from "../../../shared/format-rows.mjs";

// A web address written as text (pure), kept in one place so that one address becomes one link wherever
// it comes from: pasted, a bare address in a line of Markdown, or typed into the link card. A www.
// address is given http://: the scheme every site answers (a browser goes on to https:// by itself
// where the site has it), the one the user chose because it works everywhere. The card completes a
// host written alone with the same scheme: a name ending in a common top-level name (a list of them,
// those common on Chinese sites among them; none that is also a file's ending, so that README.md
// is no web address), localhost, an IP address, or any name with a port, with a path if it
// is given. It also keeps what names a place in its own way (another scheme, an anchor, a path); any
// other words are no address, but on a local folder's page a path written alone (typedPath: 子/计划.md,
// README.md, 报告.pdf#page=2), which its links are. How a link's address is shown (shownAddress) and
// written on a Markdown page (plainHref) are here too: one rule for the link card and the peek.

const WWW_SCHEME = "http://";
const ADDRESS = /^(https?:\/\/|www\.)\S+$/i;
const TLD = "com|org|net|io|dev|app|ai|co|cn|me|so|xyz|edu|gov|info|tech|site|page|link|cc|tv|us|uk|jp|de|fr|ru|top|vip|shop|store|online|club|wang|ltd|biz|pro|fun|icu|live|news|blog|cloud|museum|mobi|hk|tw|sg|kr|eu|ca|au";
const HOST = String.raw`[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:${TLD})|localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\]`;
const HOST_ALONE = new RegExp(String.raw`^(?:(?:${HOST})(?::\d+)?|[a-z0-9-]+:\d+)(?:[/?#]\S*)?$`, "i");
const PLACE = /^(?:#|\.{0,2}\/|assets\/|[a-z][a-z0-9+.-]*:\/\/\S|(?:mailto|tel|sms):\S)/i;

/**
 * The href of `text` when it is a web address alone (no spaces; http:// or https://, or www., which
 * gets http://), else null.
 */
export function addressOf(text) {
  const address = String(text ?? "").trim();
  if (!ADDRESS.test(address)) return null;
  return /^www\./i.test(address) ? `${WWW_SCHEME}${address}` : address;
}

/**
 * The href the link card makes of what was typed in it, trimmed: an address gets the scheme a pasted
 * one gets, what names a place of its own is as typed, nothing is "" (the link taken away), and words
 * that are none of these are null.
 */
export function typedHref(value) {
  if (!value) return "";
  if (ADDRESS.test(value)) return addressOf(value);
  if (PLACE.test(value)) return value;
  return HOST_ALONE.test(value) ? `${WWW_SCHEME}${value}` : null;
}

// The files a folder shows as documents (shared/document-link.mjs DOCUMENT_FILE): a path to one is a path whatever else its name is.
const DOCUMENT_FILE = /\.(?:html?|md|markdown|csv|tsv|jsonl)$/i;
// What a path can never start with: a scheme (https:, file:) or a drive (C:), a root (/, \), another host (//).
const NOT_PATH = /^(?:[a-z][a-z0-9+.-]*:|[/\\])/i;

/**
 * The path `value` is when it reads as one, written alone, as typed (trimmed), else null: a relative path whose last part (before
 * a # or ?) ends in an extension Gallery knows (a document's, shared/document-link.mjs; or any file's it shows: a PDF, a picture, a
 * table, shared/format-rows.mjs fileKindOf), a fragment after it or not (子/计划.md, 计划.md, 报告.pdf#page=2, ../a/b.html#b-x).
 * Words with a slash and no such ending are none (CI/CD 流程, 2026/12 周报: a title's words, which the card's search takes), nor is
 * one starting with a drive, a root or // (no way out of the folder but ..), nor one part alone ending in a code file's extension
 * (Node.js, Vue.js: a title's words as often as a file's name; ./a.js is a path). A web address is typedHref's first
 * (example.io/a.md). For a local folder's page, whose links are paths (links/index.mjs normalizeHref).
 */
export function typedPath(value) {
  const text = String(value ?? "").trim();
  if (!text || NOT_PATH.test(text) || ADDRESS.test(text) || HOST_ALONE.test(text)) return null;
  const end = text.search(/[?#]/);
  const file = end < 0 ? text : text.slice(0, end);
  if (!file || /[/\\]$/.test(file)) return null;
  const last = file.split(/[/\\]/).pop();
  // An extension after a name (.env alone is a name, no extension).
  if (!/[^.]\.[^.\s]+$/.test(last)) return null;
  if (DOCUMENT_FILE.test(last)) return text;
  const kind = fileKindOf(last);
  if (kind.kind === "unknown") return null;
  if (kind.row?.id === "code" && !/[/\\]/.test(file)) return null;
  return text;
}

// A run of escapes (%XX…), and the characters that are never shown decoded: controls, format characters (a right-to-left mark,
// U+202E), what no character is yet or is private, and every kind of space (U+00A0, U+3000: one that reads as a space would make
// two addresses look alike, and the card's comparison trims them).
const ESCAPES = /(?:%[0-9A-Fa-f]{2})+/g;
const UNSHOWN = /[\p{C}\p{Z}]/u;
const strict = typeof TextDecoder === "function" ? new TextDecoder("utf-8", { fatal: true }) : null;
// How many bytes a UTF-8 character starting with `byte` has (0: no start of one of more than one byte).
const sizeOf = (byte) => (byte >= 0xc2 && byte <= 0xdf ? 2 : byte >= 0xe0 && byte <= 0xef ? 3 : byte >= 0xf0 && byte <= 0xf4 ? 4 : 0);

/**
 * Link address `href` as written, shown to a reader (the link card's field, the peek's gray line): its escapes that stand for a
 * character outside ASCII (UTF-8: %E8%AE%A1 计) are that character, as a browser's address bar shows them; every other escape
 * stays as written (%20 too, as Chrome's bar keeps it; %25 %23 %3F %2F, which would change what it names), and so does a run that
 * is no character (a broken one), a character that is no letter to read or a space (UNSHOWN). Nothing else changes: file: stays a
 * file: address, a backslash a backslash. Shown, then left as it is, it is the same address (links/index.mjs fieldHref).
 */
export function shownAddress(href) {
  const text = String(href ?? "");
  if (!strict || !text.includes("%")) return text;
  return text.replace(ESCAPES, (run) => {
    const bytes = [];
    for (let at = 0; at < run.length; at += 3) bytes.push(parseInt(run.slice(at + 1, at + 3), 16));
    let out = "";
    for (let at = 0; at < bytes.length;) {
      const size = sizeOf(bytes[at]);
      let character = null;
      if (size && at + size <= bytes.length) {
        try {
          character = strict.decode(Uint8Array.from(bytes.slice(at, at + size)));
        } catch {
          character = null;
        }
      }
      if (character && [...character].length === 1 && !UNSHOWN.test(character)) {
        out += character;
        at += size;
      } else {
        out += run.slice(at * 3, at * 3 + 3);
        at += 1;
      }
    }
    return out;
  });
}

/**
 * A plain link's address as a page writes it (`markdown`: a Markdown page's, src/editor/page/profile.mjs): on a Markdown page its
 * spaces %20 (a Markdown link's destination holds none bare, and so the folder's link-for and "/" 子页面 write them: [年度 报告.pdf]
 * (附件/年度%20报告.pdf)), elsewhere as it is ("@", "[[" and the link card alike).
 */
export const plainHref = (href, markdown) => (markdown && typeof href === "string" ? href.replace(/ /g, "%20") : href);
