// The live frame also uses absolute paths such as /assets/ and /__gallery/.
// At the domain root a prefix test alone would send those to the static host.
export function sitePath(pathname, base) {
  if (base !== "/") return pathname.startsWith(base);
  return /^\/(?:(?:live|g|p|c|zh|manual)\/|(?:sw\.js|site\.json|sitemap\.xml|third-party-notices\.txt|404\.html|index\.html|favicon\.ico)?$)/.test(pathname);
}
