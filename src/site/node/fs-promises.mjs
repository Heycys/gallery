import fs from "./fs.mjs";
export const { constants, stat, lstat, readdir, mkdir, rm, rmdir, unlink, rename, link, symlink, readlink, copyFile, cp, utimes, chmod, access, realpath, mkdtemp, statfs, truncate, readFile, writeFile, appendFile, open, opendir, watch } = fs.promises;
export default fs.promises;
