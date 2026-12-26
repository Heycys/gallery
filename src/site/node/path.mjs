// Node's path, the POSIX one: Gallery's server in the browser runs over an in-memory disk of POSIX names (./fs.mjs).
const cwd = () => globalThis.process?.cwd?.() ?? "/";

function plain(text, absolute) {
  const parts = [];
  for (const part of text.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.length && parts.at(-1) !== "..") parts.pop();
    else if (!absolute) parts.push("..");
  }
  return parts.join("/");
}
export const sep = "/";
export const delimiter = ":";
export const isAbsolute = (file) => file.startsWith("/");
export function normalize(file) {
  if (!file) return ".";
  const absolute = isAbsolute(file);
  const text = plain(file, absolute);
  const end = text && file.endsWith("/") ? "/" : "";
  return absolute ? `/${text}${end}` : `${text}${end}` || ".";
}
export function resolve(...parts) {
  let at = "";
  for (let i = parts.length - 1; i >= 0 && !isAbsolute(at); i--) if (parts[i]) at = at ? `${parts[i]}/${at}` : parts[i];
  if (!isAbsolute(at)) at = `${cwd()}/${at}`;
  return `/${plain(at, true)}`;
}
export const join = (...parts) => normalize(parts.filter((part) => part !== "").join("/"));
export function dirname(file) {
  const text = file.replace(/(?<=.)\/+$/, "");
  const at = text.lastIndexOf("/");
  if (at === -1) return ".";
  return text.slice(0, at).replace(/\/+$/, "") || "/";
}
export function basename(file, end = "") {
  const text = file.replace(/\/+$/, "");
  const name = text.slice(text.lastIndexOf("/") + 1);
  return end && name !== end && name.endsWith(end) ? name.slice(0, -end.length) : name;
}
export function extname(file) {
  const name = basename(file);
  const at = name.lastIndexOf(".");
  return at <= 0 || /^\.+$/.test(name.slice(0, at + 1)) && at === name.length - 1 && name === ".." ? "" : name.slice(at);
}
export function relative(from, to) {
  const a = resolve(from).split("/").filter(Boolean);
  const b = resolve(to).split("/").filter(Boolean);
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => ".."), ...b.slice(same)].join("/");
}
export function parse(file) {
  const base = basename(file);
  const ext = extname(base);
  const dir = file.includes("/") ? dirname(file) : "";
  return { root: isAbsolute(file) ? "/" : "", dir, base, ext, name: ext ? base.slice(0, -ext.length) : base };
}
export const format = ({ dir, root = "", base, name = "", ext = "" }) => `${dir ? `${dir}/` : root}${base ?? `${name}${ext}`}`;
export const toNamespacedPath = (file) => file;
export const posix = { sep, delimiter, isAbsolute, normalize, resolve, join, dirname, basename, extname, relative, parse, format, toNamespacedPath };
// Windows' rules, for the few places that ask whether a name is a Windows path whatever the system.
export const win32 = {
  ...posix, sep: "\\", delimiter: ";",
  isAbsolute: (file) => /^(?:[a-z]:)?[\\/]/i.test(file),
  basename: (file, end = "") => basename(file.replaceAll("\\", "/"), end),
  dirname: (file) => dirname(file.replaceAll("\\", "/")).replaceAll("/", "\\"),
  extname: (file) => extname(file.replaceAll("\\", "/")),
  join: (...parts) => join(...parts.map((part) => part.replaceAll("\\", "/"))).replaceAll("/", "\\"),
  normalize: (file) => normalize(file.replaceAll("\\", "/")).replaceAll("/", "\\"),
  parse: (file) => parse(file.replaceAll("\\", "/")),
};
posix.posix = posix;
posix.win32 = win32;
win32.posix = posix;
win32.win32 = win32;
export default posix;
