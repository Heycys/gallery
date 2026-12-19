import path from "node:path";

// The names the migration gives (4a, docs/folders.md "Migration"): an old document's title made a file's name, an attachment
// made a name of the folder's assets/, each told apart from what is there and from the others the plan names, as the disk
// compares names (no case on Windows and macOS, NFC). Pure: the plan says what is there.
//
// A title becomes a name by the rules a file name has on Windows and macOS (src/server/document-lifecycle.mjs nameRefusal):
// \ / : * ? " < > | and control characters made spaces, blanks run together, no dot first, no dot or blank last, a device's
// name (CON, PRN, AUX, NUL, COM1–9, LPT1–9) before the first dot or alone given a "_" after it (Aux.总结 → Aux_.总结), at most
// NAME_BYTES bytes of UTF-8 (cut at a character).
// Nothing left (a title of nothing but those): the old folder's name (its slug), else "未命名文档". Each change is said
// (`why`): the plan shows it as a rename.

/** At most this many bytes of UTF-8 for the name without its extension (a path of 260 characters is Windows' old limit). */
export const NAME_BYTES = 120;
/** A path longer than this (characters) is said in the plan: Windows' programs that know no long paths cannot open it. */
export const LONG_PATH = 250;
/** A page with subpages tries this many numbers for a name its folder may have (namesIn's takePage), then takes one with no folder. */
export const FOLDER_TRIES = 100;
const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

/** `name` cut to `bytes` bytes of UTF-8 at most, never inside a character (nor between a surrogate pair). */
export function cutBytes(name, bytes = NAME_BYTES) {
  if (Buffer.byteLength(name) <= bytes) return name;
  let out = "";
  for (const character of name) {
    if (Buffer.byteLength(out + character) > bytes) break;
    out += character;
  }
  return out;
}

/**
 * The name (without extension) title `title` gives a file: { name, why: [reasons] } (`why` empty when the title is the name as
 * it is). `fallback`: the name for a title of nothing (the old folder's slug).
 */
export function nameOfTitle(title, fallback = "") {
  const why = [];
  const written = String(title ?? "").normalize("NFC");
  let name = written.replace(ILLEGAL, " ");
  if (name !== written) why.push("illegal");
  name = name.replace(/\s+/g, " ").trim();
  const trimmed = name.replace(/^[.\s]+/, "").replace(/[.\s]+$/, "");
  if (trimmed !== name) why.push("dots");
  name = trimmed;
  // A device's name before the first dot (CON, Aux.总结, com1.数据): Windows reserves it with any extension, so the "_" goes after it,
  // before the dot (CON_, Aux_.总结), the rule a file's name and a folder's go by (document-lifecycle.mjs nameRefusal,
  // ../shared/subpages.mjs folderNameRefusal). A "_" at the end left "Aux.总结_" one both refuse: a page with subpages took no number
  // that cured it (the review of S5, medium 1: takePage never returned).
  const head = name.split(".")[0];
  if (RESERVED.test(head)) {
    name = `${head}_${name.slice(head.length)}`;
    why.push("reserved");
  }
  const cut = cutBytes(name).replace(/[.\s]+$/, "");
  if (cut !== name) why.push("long");
  name = cut;
  if (!name) {
    const fall = String(fallback ?? "").normalize("NFC").replace(ILLEGAL, " ").replace(/\s+/g, " ").trim().replace(/^[.\s]+|[.\s]+$/g, "");
    name = fall && !RESERVED.test(fall.split(".")[0]) ? cutBytes(fall) : "未命名文档";
    why.push("empty");
  }
  return { name, why: [...new Set(why)] };
}

/** A name as the disk compares it (`platform`: no case on Windows and macOS; NFC everywhere). */
export const nameKey = (name, platform = process.platform) => {
  const plain = String(name).normalize("NFC");
  return platform === "win32" || platform === "darwin" ? plain.toLowerCase() : plain;
};

/**
 * Names taken in one folder: `taken(name)` whether one is (what is on the disk, `there`, and what the plan gave), `take(stem,
 * extension)` the first free of stem.ext, "stem 2.ext", "stem 3.ext"… (the number before the extension, the stem cut to keep
 * NAME_BYTES), said as { name, numbered }.
 */
export function namesIn(there = [], { platform = process.platform } = {}) {
  const keys = new Set([...there].map((name) => nameKey(name, platform)));
  const taken = (name) => keys.has(nameKey(name, platform));
  const names = {
    taken,
    take(stem, extension = "") {
      for (let number = 1; ; number++) {
        const suffix = number === 1 ? "" : ` ${number}`;
        const base = cutBytes(stem, NAME_BYTES - Buffer.byteLength(suffix)).replace(/[.\s]+$/, "") || "未命名文档";
        const name = `${base}${suffix}${extension}`;
        if (!taken(name)) {
          keys.add(nameKey(name, platform));
          return { name, numbered: number > 1 };
        }
      }
    },
    /**
     * A page's name and its subpages' folder's taken together (docs/folders.md "Subpages": 方案.html beside 方案/): the first
     * number whose stem.ext is free and whose folder `stem` is free too (`own`: the name of the document's own old folder there,
     * which is no other's: its subpages may go into it). `kids`: the page has subpages, so its folder's name must be one a folder
     * may have (`refuse(name)`: why not, null where it may: ../shared/subpages.mjs folderNameRefusal); a page with none is told
     * apart only from the folders it would pair with (a name refused pairs with none: no folder to keep free). Both names taken
     * then. Its own old folder in another case only (a slug roadmap, a title Roadmap, where the disk tells no case apart): the
     * folder as the disk writes it (`own`), so that its subpages' paths, order.json's keys and the links say what is there; the
     * file's name the title's (the pair rule compares as the disk does). A refusal no number cures (FOLDER_TRIES numbers refused:
     * the caller's `refuse` saying it of every name) leaves the page with no folder (its subpages at its own level), never a loop
     * for good. { name (the file's), folder (the folder's name, null where it pairs with none), numbered, why: ["taken" (a name
     * in the way), "folder" (no folder may have that name)] }.
     */
    takePage(stem, extension, { own = null, kids = false, refuse = () => null } = {}) {
      const why = new Set();
      const ownKey = own === null ? null : nameKey(own, platform);
      for (let number = 1; ; number++) {
        const suffix = number === 1 ? "" : ` ${number}`;
        const base = cutBytes(stem, NAME_BYTES - Buffer.byteLength(suffix)).replace(/[.\s]+$/, "") || "未命名文档";
        const folder = `${base}${suffix}`;
        const name = `${folder}${extension}`;
        const refused = refuse(folder);
        if (kids && refused) {
          why.add("folder");
          if (number < FOLDER_TRIES) continue;
          const plain = names.takePage(stem, extension, { own, kids: false, refuse });
          return { ...plain, why: [...new Set([...why, ...plain.why])] };
        }
        const isOwn = !refused && ownKey !== null && nameKey(folder, platform) === ownKey;
        const folderTaken = !refused && taken(folder) && !isOwn;
        if (taken(name) || folderTaken) {
          why.add("taken");
          continue;
        }
        keys.add(nameKey(name, platform));
        if (!refused) keys.add(nameKey(folder, platform));
        return { name, folder: refused ? null : isOwn ? own : folder, numbered: number > 1, why: [...why] };
      }
    },
    add(name) {
      keys.add(nameKey(name, platform));
    },
  };
  return names;
}

/** At most this many bytes of UTF-8 for an attachment's new first part (a disk takes 255; a number added on a clash fits after it). */
export const ASSET_BYTES = 200;

/**
 * An attachment's name in the folder's assets/: the document's stem, "-", and its first part (assets/a/b.png → <stem>-a/b.png),
 * that part cut to ASSET_BYTES where the two make more (its extension kept: the review of 4a, low 11).
 */
export function assetName(stem, relative) {
  const parts = String(relative).split(/[\\/]+/).filter(Boolean);
  const prefix = `${cutBytes(stem, 60).replace(/[.\s]+$/, "")}-`;
  let head = `${prefix}${parts[0]}`;
  if (Buffer.byteLength(head) > ASSET_BYTES) {
    const ext = parts.length === 1 ? path.posix.extname(parts[0]).slice(0, 16) : "";
    const body = parts[0].slice(0, parts[0].length - ext.length);
    head = `${prefix}${cutBytes(body, ASSET_BYTES - Buffer.byteLength(prefix) - Buffer.byteLength(ext)).replace(/[.\s]+$/, "")}${ext}`;
  }
  return [head, ...parts.slice(1)].join("/");
}

/** Whether absolute path `file` is longer than LONG_PATH characters. */
export const longPath = (file) => path.resolve(file).length > LONG_PATH;
