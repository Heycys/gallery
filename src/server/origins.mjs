// The origins the local server knows its own pages by.

/**
 * An origin of Gallery's own pages: the one a request's checks let by (./request-check.mjs: 127.0.0.1 or localhost at its port).
 * A plain page's live preview writes its words and pictures through the folder runtime with it alone (./folder-runtime.mjs
 * webEditTarget, webEditLive, webUpload: never the content source's origin, never an opaque frame's "null").
 */
export const GALLERY_ORIGIN = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}$/;
