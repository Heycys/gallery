// A slow disk, for the tests of 添加文件夹…'s count (tests/unit/folder-add-quick.mjs, the scenario folderAddQuick): every folder whose
// path holds SLOW_OPENDIR_MARK (an environment variable) is read SLOW_OPENDIR_MS late, as a network drive answers, so that a
// count of a few folders takes seconds. Loaded with node --import (NODE_OPTIONS for a server): it wraps node:fs/promises' readdir of
// a folder's entries (withFileTypes) and opendir, which the reads of a folder's levels go through (src/server/folder-scan.mjs
// readDirents: the one since 0.5.4, the other where a level is read up to so many names). Without the mark, nothing is changed.
import fs from "node:fs";

const mark = process.env.SLOW_OPENDIR_MARK;
const late = Number(process.env.SLOW_OPENDIR_MS || 500);

if (mark) {
  const opendir = fs.promises.opendir;
  fs.promises.opendir = async function slow(target, ...rest) {
    if (String(target).includes(mark)) await new Promise((resolve) => setTimeout(resolve, late));
    return opendir.call(this, target, ...rest);
  };
  const readdir = fs.promises.readdir;
  fs.promises.readdir = async function slow(target, options, ...rest) {
    if (options?.withFileTypes && String(target).includes(mark)) await new Promise((resolve) => setTimeout(resolve, late));
    return readdir.call(this, target, options, ...rest);
  };
}
