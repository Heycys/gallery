// The site's page: node src/site/page/build.mjs --engine <the window's build (src/site/build.mjs --out)> --out <a new folder>
// Everything a static host needs, for the address `--address` (https://gallerydocs.com/; its path is the one the window was built for):
//   index.html, zh/index.html   the page in English and in Chinese (./html.mjs, ./words.mjs), with its styles and the letters of its first screen in it;
//                               404.html for an address that is none
//   manual/, zh/manual/         the user's manual in both (./manual.mjs)
//   p/<id>/                     its script, the other letters and pictures, <id> being their content's hash
//   and the window's build as it is (g/<id>/, c/<hash>/, sw.js, site.json)
// `--letters`: only prints the letters the words use (for ./fonts/make.py). `--samples <folder>`: the window's samples, if not ../samples.
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { nowhere, page } from "./html.mjs";
import { MANUALS, manual } from "./manual.mjs";
import { ACTS, LANGUAGES, letters, says } from "./words.mjs";

const here = import.meta.dirname;
const root = path.resolve(here, "..", "..", "..");
const option = (name, fallback = null) => { const at = process.argv.indexOf(name); return at === -1 ? fallback : process.argv[at + 1]; };

// (Some of what the Agent's window says is the sample's.)
const samples = path.resolve(option("--samples", path.join(here, "..", "samples")));
const agent = (language) => JSON.parse(fs.readFileSync(path.join(samples, "everyday", language, "agent.json"), "utf8")).acts.agent;
const has = (language, more = {}) => letters(language, { said: says(agent(language)), ...more });
const BROWSERS = ["chrome111", "safari16.4", "firefox113"]; // older than the live window wants: there the page has its stills
const han = (all) => [...all].filter((each) => each.charCodeAt(0) >= 0x2e80).join("");
const used = { latin: [...new Set(Object.keys(LANGUAGES).map((each) => has(each)).join(""))].filter((each) => each.charCodeAt(0) < 0x2e80).sort().join(""), han: han(has("zh")), first: han(has("zh", { scene: true })), other: han(has("en")) };
if (process.argv.includes("--letters")) { process.stdout.write(JSON.stringify(used)); process.exit(0); }
const cut = JSON.parse(fs.readFileSync(path.join(here, "fonts", "letters.json"), "utf8"));
for (const [face, all] of Object.entries(used)) {
  const lost = [...all].filter((each) => !cut[face].includes(each));
  if (lost.length) throw new Error(`the words use ${lost.join(" ")}, which the cut faces do not have (${face}): src/site/page/fonts/make.py`);
}

const engine = path.resolve(option("--engine") ?? (() => { throw new Error("--engine <the window's build> is wanted"); })());
const out = path.resolve(option("--out") ?? (() => { throw new Error("--out <folder> is wanted"); })());
const { origin, pathname: base } = new URL(option("--address", "https://gallerydocs.com/"));
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const site = JSON.parse(fs.readFileSync(path.join(engine, "site.json"), "utf8"));
if (site.version !== version) throw new Error(`the window is of ${site.version}, the page would be of ${version}`);
if (fs.existsSync(out) && fs.readdirSync(out).length) throw new Error(`${out} is not empty: give a new folder`);
const esbuild = createRequire(path.join(root, "package.json"))("esbuild");
fs.cpSync(engine, out, { recursive: true });
// (The faces' licences stand with the window's.)
const line = "=".repeat(78);
fs.appendFileSync(path.join(out, "third-party-notices.txt"), `\n${[line, "The page's own letters, of each family only those its words use:", ...[["Inter", "inter"], ["Noto Sans SC", "noto-sans-sc"], ["Geist Mono", "geist-mono"]].map(([name, file]) => `${name}\n\n${fs.readFileSync(path.join(here, "fonts", `LICENSE-${file}.txt`), "utf8").replace(/\r\n?/g, "\n").trim()}`)].join("\n\n")}\n`);

const files = {};
const put = (name, bytes) => { files[name] = Buffer.from(bytes); };
const face = (name) => fs.readFileSync(path.join(here, "fonts", `${name}.woff2`));
for (const name of ["han", "mono"]) put(`${name}.woff2`, face(name));
for (const name of fs.readdirSync(path.join(here, "fonts")).filter((each) => each.startsWith("LICENSE"))) put(name, fs.readFileSync(path.join(here, "fonts", name)));
for (const name of fs.readdirSync(path.join(here, "pictures")).filter((each) => each.endsWith(".png"))) put(name, fs.readFileSync(path.join(here, "pictures", name)));
put("icon.svg", fs.readFileSync(path.join(root, "desktop", "build", "icon.svg")));
put("page.js", (await esbuild.build({ absWorkingDir: root, entryPoints: [path.join(here, "browser", "page.mjs")], bundle: true, format: "esm", target: BROWSERS, minify: true, write: false, legalComments: "none" })).outputFiles[0].contents);
const hash = createHash("sha256");
for (const name of Object.keys(files).sort()) hash.update(name).update(files[name]);
const place = `p/${hash.digest("hex").slice(0, 12)}/`;
const at = `${base}${place}`;
for (const [name, bytes] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(out, place, name)), { recursive: true }); fs.writeFileSync(path.join(out, place, name), bytes); }

// The faces. What the first screen shows travels inside the page, so that the first picture has its words on a slow line too, and nothing moves when the rest comes: the
// Latin, and the Chinese letters down to the last act (the commands' face, which only the foot of the page has, comes by itself). Of a face with two sources the browser takes for a
// letter the last one that names it (unicode-range), and a file on its way draws nothing in that face, not even the letters that are there, unless it says "swap".
// Beside Chinese the Latin is drawn 6 % larger, so that capitals and squares look one size.
const inside = (name) => `url(data:font/woff2;base64,${face(name).toString("base64")}) format("woff2")`;
const say = (family, src, more = "") => `@font-face { font-family: "${family}"; src: ${src}; ${more} }`;
const range = (all) => `unicode-range: ${[...all].map((each) => `U+${each.codePointAt(0).toString(16)}`).join(", ")};`;
const WEIGHT = "font-weight: 340 650;";
const faces = {
  en: [say("Latin", inside("latin"), WEIGHT), say("Han", inside("han-other"), `${WEIGHT} ${range(cut.other)}`)],
  zh: [say("Latin", inside("latin"), `${WEIGHT} size-adjust: 106%;`), say("Han", `url(${at}han.woff2) format("woff2")`, `${WEIGHT} font-display: swap;`), say("Han", inside("han-first"), `${WEIGHT} ${range(cut.first)}`)],
};
const small = async (text, loader) => (await esbuild.transform(text, { loader, target: BROWSERS, minify: true, legalComments: "none" })).code.trim();
const sheet = await small(fs.readFileSync(path.join(here, "page.css"), "utf8"), "css");
const choose = await small(fs.readFileSync(path.join(here, "browser", "language.js"), "utf8"), "js");
const first = await small(fs.readFileSync(path.join(here, "browser", "head.js"), "utf8"), "js");

// The stills of the window: g/<id>/first.<language>.<size>.html and act.<language>.<act>.<size>.html (../moments.mjs), one file for light and dark.
const stills = (language) => {
  const lost = [];
  const file = (name) => { const there = fs.existsSync(path.join(engine, site.root, name)); if (!there) lost.push(name); return there ? `${base}${site.root}${name}?theme=dark` : null; };
  const all = Object.fromEntries(["first", "agent", ...ACTS].map((name) => [name, Object.fromEntries(["wide", "phone"].map((size) => [size, file(`${name === "first" ? `first.${language}` : `act.${language}.${name}`}.${size}.html`)]))]));
  if (lost.length) console.warn(`${language}: the window's build has no ${lost.join(", ")}: the page stands without them`); // (./check.mjs does not let it pass)
  return all;
};
for (const [language, { place: where }] of Object.entries(LANGUAGES)) {
  const html = page({ language, origin, base, at, site, stills: stills(language), version, style: [...faces[language], say("Mono", `url(${at}mono.woff2) format("woff2")`, "font-weight: 400; font-display: swap;"), sheet].join("\n"), choose, first, script: `${at}page.js` });
  fs.mkdirSync(path.join(out, where), { recursive: true });
  fs.writeFileSync(path.join(out, where, "index.html"), html);
  console.log(`${where || "/"} ${Math.round(html.length / 1024)} KB`);
}
for (const language of Object.keys(MANUALS)) await manual({ language, out, origin, base, at, latin: faces[language][0], small, choose });
fs.writeFileSync(path.join(out, "404.html"), nowhere({ base, at }));
fs.writeFileSync(path.join(out, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[...Object.values(LANGUAGES), ...Object.values(MANUALS)].map((each) => `<url><loc>${origin}${base}${each.place}</loc></url>`).join("")}</urlset>\n`);
console.log(`built the page of ${version} into ${out} (${place})`);
