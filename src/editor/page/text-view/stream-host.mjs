// Who the stream page (./stream.mjs) is a page of: a folder's (none set: its data in the page, its windows the folder routes', the
// workbench's session) or another's, set before that module is first loaded (the embed's windowed page, ../embed-stream.mjs; docs/
// folders.md "A large text in the embed"). A host is { config (the page's data, as a folder's text page has it), post(route, body)
// (what the page asks: a window of lines, "/__gallery/folder/text-window"; anything else answered as it can), whole (the size at
// or under which the text is no stream's: its page made again; 0, none), search (whether the file's search is there: else Ctrl+F is
// the browser's), connect(options) (the workbench's session's place: connectWorkbench's options, its answer's notice, update,
// noticeRoom, reload), mounted(api) (the page's own, once it stands: ./stream.mjs's end) }.

let host = null;

/** The stream page's host from now on (above). */
export function setStreamHost(made) {
  host = made ?? null;
}

/** The stream page's host, or null (a folder's page). */
export const streamHost = () => host;
