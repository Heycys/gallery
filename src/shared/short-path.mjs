// A long path said on one line: its middle cut for "…", its start (where it is) and its end (the folder's own name, the longer part)
// kept. Characters are counted whole (an emoji is one). The sidebar's notices (SidebarFolder.tsx FolderGap) and the command
// line (src/cli/folder.mjs) name folders with it, so that a path of hundreds of characters is not written out.

/** The most characters of one path said in a notice's tip. */
export const PATH_SAID = 48;

export function shortPath(path, most = PATH_SAID) {
  const characters = Array.from(String(path ?? ""));
  if (characters.length <= most) return characters.join("");
  const head = Math.floor((most - 1) * 0.35);
  return `${characters.slice(0, head).join("")}…${characters.slice(characters.length - (most - 1 - head)).join("")}`;
}
