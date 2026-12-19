// Where the page shows a file of the report's folder (assets/<file>): the server's asset route,
// which editor.mjs gives (serveFiles) once it knows the report. A picture in a table cell's text is
// shown there (components/table/ cellPicture). No imports: a component's index.mjs reads it while
// the registry is still being made.

let fileUrl = (path) => path;
let marksOf = () => null;

/** Where the page shows a file of the report's folder from now on: `urlOf(path)`. */
export const serveFiles = (urlOf) => {
  fileUrl = urlOf;
};

/** Where the page shows `path`, a file of the report's folder (assets/<file>). */
export const servedFile = (path) => fileUrl(path);

/**
 * What a picture of a file the page put in carries besides its address from now on: `marks(path)` -> { attribute:
 * value } or null (a local folder's Markdown page: an embed of Obsidian's, data-md-wiki and its name its alt, as the
 * view writes one: editor/page/folder-doc.mjs).
 */
export const markPictures = (marks) => {
  marksOf = marks;
};

/** `img`, a picture of file `path` the page put in, given what such a picture carries here (markPictures), its alt among them. */
export const markPicture = (img, path) => {
  for (const [name, value] of Object.entries(marksOf(path) ?? {})) img.setAttribute(name, value);
  return img;
};
