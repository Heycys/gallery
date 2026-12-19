import { PURPOSE, resolveResource, servingHeaders } from "../core/resources.mjs";
import { iconImage } from "../render/emoji.mjs";
import { diskFiles } from "../shared/disk-files.mjs";
import { serveFound } from "../shared/http.mjs";
import { serveStamped } from "./media-route.mjs";

/**
 * GET /__gallery/edit/icon?value=…&slug=…[&tab]: a page icon as one image, by its value (the workbench's tree and menus, a page
 * block's icon, the "@" menu's rows), the workspace's routes' (./routes.mjs) and a local folder's (./folder-runtime.mjs: a page
 * block naming a document of another folder, 3e). An emoji's, a glyph's and an icon's never change, so a refresh draws it
 * from the cache at once; a picture of the document's folder (`place`: the document's, src/core/documents/place.mjs; null for
 * none, a picture then none) may be written again under its name: asked for again each time, its stamp its tag, and answered
 * 304 while it did not change (./media-route.mjs serveStamped). A picture is the ResourceResolver's to say
 * (src/core/resources.mjs: its real path held to the place's root), sent as the media routes send one (servingHeaders: its type
 * by its name, a sandbox of no permission and nosniff whatever it is: an SVG opened on its own runs nothing in Gallery's
 * origin), read through a handle that is still the file; one by its name the disk refuses (a link out, a secret, a real name
 * of another type) 404.
 */
export function serveIcon(request, response, { value, place, tab = false }) {
  const again = () => (place ? resolveResource(place, value, PURPOSE.picture, diskFiles) : null);
  const picture = again();
  // A picture of the folder by its name (the lexical answer: an emoji or an icon's value is none, and is drawn below).
  const named = place ? resolveResource(place, value, PURPOSE.picture) : null;
  if (named && (named.allowed || named.reason === "outside")) return serveStamped(request, response, picture.allowed ? picture.path : null, servingHeaders("asset", picture.target ?? value), () => (again()?.allowed ? again().path : null));
  const image = iconImage({ value, place, tab });
  return serveFound(response, image?.body, { type: image?.type, headers: { "Cache-Control": "max-age=31536000, immutable" } });
}
