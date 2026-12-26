// What the server would read a script with TypeScript for (3.4 MB, and the page waits): each answer for the samples' scripts was made as the
// site was built (src/site/first-start.mjs) and is on the disk by the script's hash. A script a visitor writes is read as ever, TypeScript fetched then.
import { createHash } from "node:crypto";
import { remoteOf } from "node:fs";

/** The answer to `question` about `source`: as it was made, else `make()`'s (written down while the site is built). */
export function askedBefore(question, source, make) {
  const site = globalThis.gallerySite;
  const key = `${question} ${createHash("sha256").update(source).digest("hex")}`;
  const known = site?.answers?.[key];
  if (known !== undefined) return known;
  const made = make();
  if (site?.making) (site.answers ??= {})[key] = made;
  return made;
}
/** What stands for the bytes of a file that is still on the site (its address there, which its content names), or null. */
export const digestAway = (file) => remoteOf(file)?.url.split("/").slice(-2).join("/") ?? null;
