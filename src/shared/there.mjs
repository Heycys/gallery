import nodeFs from "node:fs";
import fs from "node:fs/promises";

// Whether something is at a path, in three answers (docs/folders.md "Three answers"; 0.5.4): there, gone, or not to be said now.
// Only ENOENT and ENOTDIR say nothing is there. Any other failure of a look (EACCES and EPERM: no right to it, or a file on its way
// out on Windows; EBUSY: another program holds it; EIO: a disk or a share that stumbled) says nothing of the file, and whoever takes
// a document for gone, gives its place to another, or takes a name for free on it, would cost that document its id and its history.
// So nothing is done on such an answer: it is asked again later (src/server/folder-unsaid.mjs), and what waits for it waits.

/** What a look answers where the disk does not say now whether anything is there. */
export const UNSAID = Symbol("not to be said now");

/** Whether `error` (of a stat, a read, a listing) says that nothing is there. */
export const saysGone = (error) => error?.code === "ENOENT" || error?.code === "ENOTDIR";

/** What is at `target`: its stat (a link's own; `follow`: what it leads to), null where nothing is, UNSAID. `bigint`: the stat's numbers exact. */
export const lookAt = async (target, { follow = false, bigint = false } = {}) => {
  try {
    return await (follow ? fs.stat(target, { bigint }) : fs.lstat(target, { bigint }));
  } catch (error) {
    return saysGone(error) ? null : UNSAID;
  }
};

/** lookAt, at once. */
export const lookAtSync = (target, { follow = false, bigint = false } = {}) => {
  try {
    return follow ? nodeFs.statSync(target, { bigint }) : nodeFs.lstatSync(target, { bigint });
  } catch (error) {
    return saysGone(error) ? null : UNSAID;
  }
};

/** Whether nothing is at `target`, said for sure (never on UNSAID). */
export const goneSync = (target) => lookAtSync(target) === null;
/** Whether something is at `target`, or may be (UNSAID): what a name is not free for. */
export const mayBeThereSync = (target) => lookAtSync(target) !== null;

/** The error of an act on `target` that the disk said nothing of ("UNSAID", none of the disk's own codes): nothing was done. */
export const unsaidError = (target) => Object.assign(new Error(`${target} cannot be looked at now: left as it is`), { code: "UNSAID" });
/** lookAt, an UNSAID answer thrown (unsaidError): of what is about to be moved or taken away. */
export const lookIn = async (target, options) => {
  const seen = await lookAt(target, options);
  if (seen === UNSAID) throw unsaidError(target);
  return seen;
};
