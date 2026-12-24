// Whether two looks at the disk are of one file (or folder): its volume and its number there.
//
// Node 22.12 to 22.16 (libuv 1.49) on Windows 11 24H2 and later answers a stat by a path with the volume 0, a stat of an open handle
// with the volume's own number (17 on answers both alike). A handle compared with its path was then never the same file: no .gitignore counted, no picture of a
// document was served. Where one of the two has no volume the number there tells, with the time the file was made.

/** Stats `a` and `b` ({ bigint: true }), either may be none: whether both are of one file. */
export const sameFile = (a, b) => Boolean(a && b) && a.ino === b.ino && (a.dev === b.dev || ((a.dev === 0n) !== (b.dev === 0n) && a.birthtimeNs === b.birthtimeNs));

/** Identities `a` and `b` kept as "<volume>:<number>": whether they are one's (kept by such a Node, asked by another). */
export const sameIdentity = (a, b) => {
  if (!a || !b || a === b) return Boolean(a) && a === b;
  const [[one, mine], [other, theirs]] = [a.split(":"), b.split(":")];
  return mine === theirs && (one === "0") !== (other === "0");
};
