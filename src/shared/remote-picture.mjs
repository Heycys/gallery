// What stands for a picture of the web that a local folder's settings do not show (文件夹设置… › 显示远程图片 off, stage P4b;
// docs/folders.md "The settings"): a light grey box with a picture's mark crossed out, of no words (the server that serves the
// page does not know the reader's language), the picture's address under the pointer (its title). The server puts it in
// place of an image block's or an atom's picture (src/server/folder-view.mjs servedView), the editor in place of an atom's
// picture it builds again from the file (src/editor/page/folder-pictures.mjs).

export const REMOTE_OFF = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90"><rect width="160" height="90" rx="6" fill="#88888818"/><g fill="none" stroke="#88888888" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="66" y="31" width="28" height="22" rx="3"/><path d="m69 50 7-8 5 5 4-4 6 7"/><path d="M62 27l36 32"/></g></svg>')}`;

/** Whether `src` is a picture of the web (http, https, or an address with no scheme of its own: //…). */
export const remotePicture = (src) => /^(?:https?:)?\/\//i.test(String(src ?? "").trim());
