// Where each act of the window (./browser/acts.mjs) comes to rest, as stills like the first frame (./first.mjs, which asks for them as it makes that): for a visitor whose window is not
// live yet, for one whose window never is, for a phone, and for pictures of the page around it.
//
// Each is one HTML file, light and dark. A short script in it does two things, by its address (`?theme=dark&below=120`) or by a message to its window ({ theme: "light" | "dark" | "",
// below: 120 }; a page opened as a file reaches into none of its frames any other way): its theme, and how much of its foot is cut off (./browser/gallery.mjs `below`, in the still's own px).
import { wait } from "./drive.mjs";

/** The sizes (./first.mjs SIZES) they are made at, how much of the window's foot is under the screen's edge meanwhile (what Gallery places by the room there is, a menu, stands above
 * that), and the widths their tables are laid out for. */
export const REST = { wide: { below: 124, widths: [1200, 1250] }, phone: { below: 0, widths: [320, 440] } };

// (Nothing of it moves as it is shown: a card that fades in stands there. And a table's row of sums stands at the foot of what is seen of it, whose height Gallery's script puts in px.)
const STANDS = `*, ::before, ::after { animation-duration: 0s !important; animation-delay: 0s !important; transition: none !important }
.dv-scroll { --doc-sideways-bar: 0px !important; overflow-x: hidden !important } .dv-stage { height: 100% !important } .dv-calc-row { top: auto !important; bottom: 0; transform: none !important }`;
const SCRIPT = `<script>
{
  const pages = [...document.querySelectorAll("iframe[data-first-page]")];
  const wear = (theme) => {
    const dress = () => { for (const [root, name] of [[document.documentElement, "theme"], ...pages.map((page) => [page.contentDocument?.documentElement, "docTheme"])]) if (root) theme ? root.dataset[name] = theme : delete root.dataset[name]; };
    dress();
    for (const page of pages) page.onload = dress;
  };
  const cut = (below) => document.documentElement.style.setProperty("--site-below", \`\${below}px\`);
  const asked = new URLSearchParams(location.search);
  if (asked.has("theme")) wear(asked.get("theme"));
  if (asked.has("below")) cut(Number(asked.get("below")));
  addEventListener("message", ({ data }) => { if (typeof data?.theme === "string") wear(data.theme); if (typeof data?.below === "number") cut(data.below); });
}
</script>`;

/** Of the window in `page`, live: { <act>: html }. `make({ widths, more })`: the window as it stands, as a still (./first.mjs). */
export async function momentStills(page, { size, make }) {
  const { below, widths } = REST[size];
  const made = {};
  await page.evaluate((below) => gallery.below(below), below);
  for (const act of await page.evaluate(() => gallery.acts.names)) {
    await page.evaluate((act) => gallery.acts.enter(act, { play: false }), act);
    await wait(1000);
    const html = await make({ widths, more: STANDS });
    // (Where a dialog would open says the window's height, and none is open: a still is then the same file for every height.)
    made[act] = html.replace(/--doc-dialog-[\w-]+: [^;]*;/g, "").replace(/--site-below: [^;"]*/g, "--site-below: 0px").replace(/<\/body>\s*<\/html>\s*$/, () => `${SCRIPT}</body></html>`);
  }
  await page.evaluate(() => gallery.below(0));
  return made;
}
