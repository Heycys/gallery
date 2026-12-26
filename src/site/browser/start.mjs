// Gallery's server, started once the disk is laid out (its modules read their own package's files as they load), and what the second
// bundle (./later.mjs: the conversions and jsdom, asked for by an export alone) shares with this one: the stand-ins for Node's modules
// (one disk) and the words' language. src/site/build.mjs makes both.
import "site:quoted"; // (first: see src/site/build.mjs)
import { startProductionServer } from "../../server/production.mjs";
import { workers } from "../node/worker_threads.mjs";
import { SHARED } from "site:shared";
import markdown from "../../formats/markdown/markdown-worker.mjs";
import search from "../../server/search-worker.mjs";
import webParse from "../../formats/web-html/web-parse.mjs";
import longText from "../../server/long-text-worker.mjs";
import yamlOutline from "../../server/text-kinds/yaml-outline-worker.mjs";
import sheet from "../../server/sheet-worker.mjs";

const site = (globalThis.gallerySite ??= {});
site.shared = SHARED;
let later = null;
/** The second bundle, fetched the first time something of it is asked for: { readView, worker }. */
site.later = () => (later ??= import(/* @vite-ignore */ `${site.root}later.js`));
const transfer = (given) => { void site.later().then(({ worker }) => worker(given)); };
workers({ "worker.mjs": transfer, "markdown-worker.mjs": markdown, "search-worker.mjs": search, "web-parse.mjs": webParse, "long-text-worker.mjs": longText, "yaml-outline-worker.mjs": yamlOutline, "sheet-worker.mjs": sheet });

export const begin = (port) => startProductionServer({ port, web: "/app/web", kind: "cli", signals: false, exit() {} });
