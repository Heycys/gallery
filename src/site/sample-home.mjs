// The samples' home page: Gallery's own, as a first start makes it, its cards filled in as somebody who uses it has them
// (samples/<language>/home.json). A card that asks the web (the weather), and those with nothing to show yet, are left out.
// The wide board is six rows with no gap in them, and the page has less room above and under it than Gallery gives one (ROOM), so that at
// the page's usual sizes the whole of it stands over the screen's lower edge, which cuts the window: nothing to scroll (the owner's 2026-12-26).
// (The six are 464px; a browser with its bookmarks shown, 1536 x 695, leaves 478.)
// (A card's cells on a wide board, then on a narrow one, eight across; one of six or seven, as the site's window has at 860px, sets the
// narrow one's cards one after another, a wide and a square one to a row.)
const PLACES = { today: [[0, 0, 4, 2], [0, 0, 4, 2]], countdown: [[4, 0, 4, 2], [4, 0, 2, 2]], habit: [[8, 0, 4, 2], [0, 2, 4, 2]], note: [[8, 4, 4, 2], [6, 0, 2, 2]], stats: [[4, 2, 8, 2], [4, 4, 4, 4]], todos: [[0, 2, 4, 4], [0, 4, 4, 4]], recent: [[4, 4, 4, 2], [4, 2, 4, 2]] };
const ROOM = "    main.gallery-page { padding-top: clamp(12px, 100vh - 476px, 24px); padding-bottom: clamp(0px, 100vh - 488px, 8px); }\n    .gallery-board { margin-bottom: 0; }\n";

/** A day so many days from the visitor's own, written {{day+19}} on the disk and made a date as the server starts (browser/server.mjs). */
const day = (from) => `{{day${from < 0 ? "-" : "+"}${Math.abs(from)}}}`;

export function sampleHome(html, { countdown, habit, note }) {
  const data = { countdown: { title: countdown.title, date: day(countdown.day) }, habit: { name: habit.name, days: habit.ago.map((ago) => day(-ago)) }, note: { text: note } };
  const met = new Set();
  const made = html.replace(/ *<section class="gallery-card" data-card-id="(\w+)"[^>]*>([\s\S]*?)<\/section>\n/g, (whole, id, inner) => {
    const card = /data-doc-component="gallery\/([\w-]+)"/.exec(inner)?.[1];
    if (!PLACES[card]) return "";
    met.add(card);
    const [[x, y, w, h], [nx, ny, nw, nh]] = PLACES[card];
    const filled = data[card] ? inner.replace(/(<script type="application\/json">)[^<]*(?=<\/script>)/, (_, tag) => tag + JSON.stringify(data[card])) : inner;
    if (data[card] && filled === inner) throw new Error(`the home page's ${card} card holds no data to fill in`);
    return `      <section class="gallery-card" data-card-id="${id}" data-x="${x}" data-y="${y}" data-w="${w}" data-h="${h}" data-narrow-x="${nx}" data-narrow-y="${ny}" data-narrow-w="${nw}" data-narrow-h="${nh}">${filled}</section>\n`;
  });
  const missing = Object.keys(PLACES).filter((card) => !met.has(card));
  if (missing.length) throw new Error(`the default home page has no card of ${missing.join(", ")} any more (src/site/sample-home.mjs)`);
  const roomy = made.replace(/(?=  <\/style>\n<\/head>)/, ROOM);
  if (roomy === made) throw new Error("the default home page has no style of its own to add to any more (src/site/sample-home.mjs)");
  return roomy;
}
