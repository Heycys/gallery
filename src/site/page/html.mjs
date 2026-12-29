// The site's page in one language, as plain HTML: everything there is to read stands in it before a script runs.
import { head, line, safe, talk, text } from "./set.mjs";
import { ACTS, BUILDS, LANGUAGES, MANUAL, REPOSITORY, SKILL } from "./words.mjs";

export const GROUND = "#0d0b0a"; // (--ground of ./page.css)
const sign = (drawn) => `<svg class="sign" viewBox="0 0 16 16" aria-hidden="true">${drawn}</svg>`;
const COPY = sign('<path d="M5.75 5.25v-1.5a1.25 1.25 0 0 1 1.25-1.25h5.25a1.25 1.25 0 0 1 1.25 1.25V9a1.25 1.25 0 0 1-1.25 1.25h-1.5"/><rect x="2.5" y="5.75" width="7.75" height="7.75" rx="1.25"/>');
const GET = sign('<path d="M8 2.5v7.5M4.8 6.9 8 10.1l3.2-3.2M3 13.25h10"/>');
const SEND = sign('<path d="M8 12.75v-9.5M3.9 7.35 8 3.25l4.1 4.1"/>');
const CLOSE = sign('<path d="m4.25 4.25 7.5 7.5m0-7.5-7.5 7.5"/>');
const DONE = sign('<path class="tick" pathLength="1" d="m3.25 8.6 3.1 3.15 6.4-7.25"/>');

/** What an address of the site's that is none shows, in both languages (a static host has one such page). */
export const nowhere = ({ base, at }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Gallery: page not found</title>
<meta name="robots" content="noindex">
<meta name="color-scheme" content="dark">
<link rel="icon" href="${at}icon.svg" type="image/svg+xml">
<style>:root { color-scheme: dark; } body { margin: 0; min-height: 100vh; display: grid; align-content: center; justify-items: center; gap: 14px; background: ${GROUND}; color: #c9c5be; font: 16px/28px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif; } b { margin-bottom: 14px; color: #f5f2ed; font: 400 28px/40px "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif; } p { margin: 0; text-align: center; } a { color: #f5f2ed; text-underline-offset: 4px; text-decoration-color: #67625b; }</style>
</head>
<body>
<b translate="no">Gallery</b>
${Object.values(LANGUAGES).map(({ html, place, lost: [words, link] }) => `<p lang="${html}">${safe(words)} <a href="${base}${place}">${safe(link)}</a></p>`).join("\n")}
</body>
</html>
`;

/** `at`: where the page's own files are; `stills`: { first | agent | <act>: { wide, phone } }, the addresses of the window's stills (null: this build of the window has it not). */
export function page({ language, origin, base, at, site, stills, version, style, choose, first, script }) {
  const said = LANGUAGES[language];
  const url = (place) => `${origin}${base}${place}`;
  // What leads away from the page opens beside it; the places on it are scrolled to.
  const link = ([words, href]) => { const to = href === MANUAL ? `${base}${said.place}${href}` : href; return `<a href="${to}"${to.startsWith("#") ? "" : ' target="_blank" rel="noopener"'}>${safe(words)}</a>`; };
  const [foreign, theirs] = Object.entries(LANGUAGES).find(([name]) => name !== language);
  // The window as a picture: on a phone, in a low window and without a script each act has its own, under its words.
  const still = (name, alt) => `<div class="still"><div class="box" role="img" aria-label="${safe(alt)}">${["wide", "phone"].filter((size) => stills[name][size]).map((size) => `<iframe class="gallery-first ${size}" src="${stills[name][size]}" title="${safe(alt)}" loading="lazy" tabindex="-1" inert></iframe>`).join("")}</div></div>`;
  const say = (id, tag, { headline, line: tell, try: hand, alt }) => `
        <div class="say${id === "start" ? " on" : ""}" id="${id}"><${tag}>${head(headline, language)}</${tag}><p class="line"><span class="tell">${line(tell, language)}</span>${hand ? ` <span class="try">${line(hand, language)}</span>` : ""}</p>${id === "start" ? `<p class="asked"><span>${talk(said.agent.ask, language)}</span><i class="send">${SEND}</i></p>` : ""}${still(id === "start" ? "agent" : id, alt)}${id === "start" && site.noscript ? `<noscript><p class="line">${line(site.noscript[language], language)}</p></noscript>` : ""}</div>`;
  // The visitor's own system stands under the closing sentence (./browser/page.mjs finds out which; without it Windows, the most frequent), the others with the desktop app.
  const build = ([system, [words, more]], own) => `<a class="build ${own ? "button" : "quiet"}" data-system="${system}" href="${REPOSITORY}/releases/download/v${version}/${BUILDS[system](version)}"><span>${safe(words)}</span>${more ? `<small>${safe(more)}</small>` : ""}${GET}</a>`;
  const [own, ...others] = Object.entries(said.app.builds);
  const copy = (rows) => `<div class="copy" translate="no"><pre><code>${rows.map((row) => `<span class="row"><span>${safe(row)}</span></span>`).join("")}</code></pre><button type="button"><span class="state">${COPY}<span>${safe(said.copy)}</span></span><span class="state" aria-hidden="true">${DONE}<span>${safe(said.copied)}</span></span></button></div>`;
  const skill = ([words, more]) => `<a class="file quiet" href="${REPOSITORY}/releases/download/v${version}/${SKILL(version)}"><span>${safe(words)}</span><small>${safe(more)}</small>${GET}</a>`;
  // What one does comes first, what one should know about it after it, a row for each.
  const way = (id, title, doing, about) => `
      <div class="way" id="${id}" data-way="${id}"><h3>${safe(title)}</h3><div class="do">${doing}</div><div class="about">${about.map((each) => `<p>${text(each, language)}</p>`).join("")}</div></div>`;
  // The Agent's window (./browser/agent.mjs): its box is real, the rest of it comes with the script, without which it is not shown.
  const { name, note, close, hint, send, suggested, ask, asked, steps, end, read, edit, own: answers } = said.agent;
  const agent = `<section class="agent" tabindex="-1" aria-label="${safe(`${name} (${note})`)}">
        <header class="agent-top"><b>${safe(name)}</b><span>${safe(note)}</span><button type="button" class="agent-close" aria-label="${safe(close)}">${CLOSE}</button></header>
        <div class="agent-room"><ol role="log"></ol></div>
        <ul class="agent-asks" aria-label="${safe(suggested)}"></ul>
        <form class="agent-box"><span class="agent-typed" aria-hidden="true"><span></span></span><input type="text" placeholder="${safe(hint)}" aria-label="${safe(hint)}" autocomplete="off" spellcheck="false" enterkeyhint="send"><button class="send" aria-label="${safe(send)}" disabled>${SEND}</button></form>
      </section>`;
  const dot = (id, short, on = false) => `<a href="#${id}"${on ? ' aria-current="true"' : ""}><span>${safe(short)}</span></a>`;
  const data = { language, engine: `${base}${site.script}`, stills, agent: { ask, asked, steps, end, read, edit, own: answers }, tap: said.window.tap, opening: said.window.opening, failed: said.window.failed, copied: said.copied, other: `${base}${theirs.place}` };

  return `<!doctype html>
<html lang="${said.html}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script data-zh="${language === "en" ? base + theirs.place : ""}">${choose}</script>
<title>${safe(said.title)}</title>
<meta name="description" content="${safe(said.description)}">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="${GROUND}">
<link rel="canonical" href="${url(said.place)}">
${Object.values(LANGUAGES).map(({ html, place }) => `<link rel="alternate" hreflang="${html}" href="${url(place)}">`).join("\n")}
<link rel="alternate" hreflang="x-default" href="${url("")}">
<link rel="icon" href="${at}icon.svg" type="image/svg+xml">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Gallery">
<meta property="og:title" content="${safe(said.title)}">
<meta property="og:description" content="${safe(said.description)}">
<meta property="og:url" content="${url(said.place)}">
<meta property="og:locale" content="${said.html === "en" ? "en_US" : "zh_CN"}">
<meta property="og:locale:alternate" content="${theirs.html === "en" ? "en_US" : "zh_CN"}">
<meta property="og:image" content="${origin}${at}social.${language}.png">
<meta property="og:image:width" content="2400">
<meta property="og:image:height" content="1260">
<meta property="og:image:alt" content="${safe(said.social)}">
<meta name="twitter:card" content="summary_large_image">
<script data-carrier="${base}sw.js"${stills.first.wide ? ` data-still="${stills.first.wide}"` : ""}>${first}</script>
<style>${style}</style>
<script>galleryLetters()</script>
<link rel="modulepreload" href="${script}">
</head>
<body id="top">
<a class="skip" href="#download">${safe(said.skip)}</a>
<header class="bar">
  <a class="bar-name" href="#top" translate="no">Gallery</a>
  <nav class="bar-links" aria-label="${safe(said.nav)}">${said.links.map(link).join("")}<a class="bar-language" href="${base}${theirs.place}" lang="${theirs.html}" hreflang="${theirs.html}">${safe(said.other)}</a></nav>
  <a class="button" href="#download">${safe(said.get)}</a>
</header>
<main>
  <div class="scene">
    <div class="stage">
      <div class="words">${say("start", "h1", said.first)}${ACTS.map((name) => say(name, "h2", said.acts[name])).join("")}
      </div>
      <nav class="dots" aria-label="${safe(said.screens)}">${dot("top", said.first.short, true)}${ACTS.map((name) => dot(name, said.acts[name].short)).join("")}</nav>
      <div class="window"><div class="box"></div><script>galleryStill(${JSON.stringify(said.window.alt)})</script></div>
      ${agent}
    </div>
  </div>
  <script>gallerySeen()</script>
  <section class="end" id="download">
    <div class="end-words"><h2>${head(said.end.headline, language)}</h2><p class="line"><span class="tell">${line(said.end.line, language)}</span> <span class="tell">${line(said.end.more[0], language).replace(said.end.more[1], (words) => `<a href="#skill">${words}</a>`)}</span></p></div>
    <p class="own">${build(own, true)}</p>
    <div class="ways">${way("app", said.app.title, `<ul class="builds">${others.map((each) => `<li>${build(each)}</li>`).join("")}</ul>`, said.app.about)}${way("command", said.command.title, copy(said.command.code), said.command.about)}${way("skill", said.skill.title, skill(said.skill.file) + copy(said.skill.code), said.skill.about)}
    </div>
  </section>
  <section class="ask" id="questions">
    <h2>${safe(said.questions.title)}</h2>
    <div class="list">${said.questions.all.map(([question, answer], i) => `
      <details${i ? "" : " open"}><summary>${safe(question)}</summary><p>${text(answer, language)}</p></details>`).join("")}
    </div>
  </section>
</main>
<footer class="foot"><a class="foot-name" href="#top" translate="no">Gallery</a><p>${said.foot.line.split(/(?<=\.) /).map((each) => `<span>${line(each, language)}</span>`).join(" ")}</p><nav class="foot-links" aria-label="${safe(said.nav)}">${[...said.foot.links, [said.foot.notices, `${base}third-party-notices.txt`]].map(link).join("")}</nav></footer>
<script type="application/json" id="data">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>
<script type="module" src="${script}"></script>
<link rel="modulepreload" href="${base}${site.script}">
</body>
</html>
`;
}
