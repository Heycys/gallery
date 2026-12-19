import fs from "node:fs/promises";
import path from "node:path";
import { PURPOSE, resolveResource } from "../core/resources.mjs";
import { diskFiles } from "../shared/disk-files.mjs";
import { mediaTypeOf } from "../shared/media.mjs";
import { referenceOf } from "../shared/resource-rules.mjs";
import { vaultInner } from "./folder-links.mjs";

/**
 * A picture a Markdown document names (`src`, as the file writes it), { path, target } or null, found as the folder's page serves
 * it (its runtime's picture route, folder-runtime.mjs pictureOf) and as 导出为 Word reads it (src/server/folder-rich.mjs, the
 * command gallery export): a reference of the document's, resolved by the ResourceResolver (src/core/resources.mjs: the relative
 * rule; its real path held to the folder's root, a link out refused; "/…" read from the folder's root, as Obsidian and this route
 * always read it); the first of them that is there decides, a picture by its type alone. With `wiki` (an embed of Obsidian's,
 * ![[图.png]]): the vault's own places after that, the root, its attachments folder, then the one file of that name. null for none
 * of these. A folder of a vault added alone (K2 of the Obsidian alignment: the dialect's `vault`) reads a path from the root from
 * the vault's, as Obsidian does: one into the folder (its path in the vault before it, folder-links.mjs vaultInner) without that,
 * any other one none here (the vault's elsewhere, never read); its attachments folder is the folder's already (folder-scan.mjs
 * vaultPlace), and so is a file found by its name.
 *   place: the document's (core/documents/place.mjs: its folder's root the resource root)
 *   root: the folder's root (a .md in no folder: the folder its links are read from)
 *   dialect: the folder's Markdown dialect ({ obsidian, attachments }), filesCalled(name): the files of the folder by that name
 *   (folder-scan.mjs filesNamed's: a list of paths from the root, posix)
 */
export async function markdownPicture({ place, root, dialect = {}, filesCalled }, src, wiki = false) {
  if (typeof src !== "string" || !src) return null;
  // A reference read from the folder's root: "../" up to it from the document's folder, then `rest` as written.
  const up = path.relative(place.baseDir, root).split(path.sep).filter(Boolean);
  const fromRoot = (rest) => [...up, rest.replace(/^[\\/]+/, "")].join("/");
  // The same of the vault's root (a folder of a vault added alone): `inner`'s parts taken off, null for a path not into the folder.
  const inner = vaultInner(root, dialect.vault).split("/").filter(Boolean);
  const fromVault = (rest) => {
    if (!inner.length) return fromRoot(rest);
    const parts = [];
    for (const part of rest.split(/[\\/]+/)) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (!parts.length) return null;
        parts.pop();
      } else parts.push(part);
    }
    const key = (part) => {
      try {
        return decodeURIComponent(part).toLowerCase();
      } catch {
        return part.toLowerCase();
      }
    };
    if (parts.length <= inner.length || inner.some((part, at) => key(part) !== key(parts[at]))) return null;
    return fromRoot(parts.slice(inner.length).join("/"));
  };
  const bare = src.replace(/^[\\/]+/, "");
  const candidates = [src.startsWith("/") ? fromVault(bare) : src];
  // A vault's Markdown link is read from its root too, as Obsidian reads one (its "absolute" links: stage P2c).
  if (wiki || dialect.obsidian) candidates.push(fromVault(bare));
  if (wiki && dialect.attachments) {
    const at = dialect.attachments.split(/[\\/]/).filter((part) => part && part !== ".").map(referenceOf).join("/");
    const inside = at ? `${at}/${bare}` : bare;
    candidates.push(dialect.attachments.startsWith("./") ? inside : fromRoot(inside));
  }
  // A picture by its reference's name and by its real path's both (a link named x.png that leads to a page is none),
  // { path: its real path, target: the name it is sent as }; null for a file there that is none; undefined for none there.
  const picture = async (ref) => {
    const found = resolveResource(place, ref, PURPOSE.any, diskFiles);
    if (!found.allowed || !(await fs.stat(found.path).catch(() => null))) return undefined; // none there: the next one
    const named = resolveResource(place, ref, PURPOSE.picture, diskFiles);
    return named.allowed && mediaTypeOf(named.path).startsWith("image/") ? { path: named.path, target: named.target } : null;
  };
  for (const candidate of candidates) {
    if (candidate === null) continue;
    const found = await picture(candidate);
    if (found !== undefined) return found;
  }
  let written = src.split(/[?#]/)[0];
  try {
    written = decodeURIComponent(written);
  } catch {}
  const parts = written.split(/[\\/]/).filter(Boolean);
  if (!wiki || parts.length !== 1) return null;
  const named = await filesCalled(parts[0]);
  if (named.length !== 1) return null;
  return (await picture(fromRoot(named[0].split("/").map(referenceOf).join("/")))) ?? null;
}
