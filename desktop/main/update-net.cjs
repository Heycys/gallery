"use strict";
// The way out to GitHub for the app's updates, the check and the download alike (docs/desktop.md "Check for updates", **The way out**):
// sessions of Electron's of their own, in memory. One follows the system's proxy (its automatic settings too), as every page of
// Chromium's does. An app started with the usual variables (HTTPS_PROXY, else ALL_PROXY; NO_PROXY) has a second one, which goes by that
// proxy alone and is asked first; the system's is asked when it fails, so that a proxy that no longer runs, wants a sign-in or does not
// let GitHub through keeps nobody from the updates. Two sessions, and not one with both in its list of proxies:
// Chromium goes on to the next of a list only when it cannot connect to the one before.
const { netHop } = require("./updates.cjs");

/** How long the one way may say nothing before the other is asked as well, in ms: well within the 8 seconds of a check (updates.cjs GITHUB_TIMEOUT). */
const SILENT = 3000;

/** A variable's proxy as Chromium's rules write one ("socks5://127.0.0.1:7890"); null for none, one that cannot be read, or one that wants a name and a password (Chromium's rules hold none). */
function proxyOf(value) {
  if (!value) return null;
  try {
    const url = new URL(value.includes("://") ? value : `http://${value}`);
    const scheme = { "http:": "http", "https:": "https", "socks:": "socks5", "socks4:": "socks4", "socks4a:": "socks4", "socks5:": "socks5", "socks5h:": "socks5" }[url.protocol];
    return scheme && url.hostname && !url.username && !url.password ? `${scheme}://${url.hostname}${url.port ? `:${url.port}` : ""}` : null;
  } catch {
    return null;
  }
}

/** NO_PROXY as Chromium's bypass rules: a name is itself and what is under it, with or without a dot or *. before it; an address, a range and * as they are. */
const bypassOf = (value = "") => value.split(/[\s,]+/).filter(Boolean).flatMap((entry) => {
  const name = entry.replace(/^\*?\./, "");
  return /[a-z]/i.test(name) && !name.includes("/") && !name.includes("::") ? [name, `*.${name}`] : [name];
}).join(";");

/** What the variables ask for: { proxy, bypass }, or null when they name no proxy that can be used. */
function proxyFrom(env) {
  const proxy = proxyOf(env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy);
  return proxy && { proxy, bypass: bypassOf(env.NO_PROXY || env.no_proxy) };
}

/**
 * What updates.cjs and install-update.cjs ask with, once the app is ready: { fetch, hop }, hop being updates.cjs netHop's. Nothing but
 * https leaves by it, a redirect's next address included; the tests' feed alone (GALLERY_UPDATE_FEED) may be http.
 */
function createUpdateNet({ net, session, env = process.env, log = () => {}, silent = SILENT }) {
  /** A way out: its session, once the proxy's rules hold (none: the system's). */
  const wayBy = (name, partition, rules) => {
    const own = session.fromPartition(partition, { cache: false });
    if (!env.GALLERY_UPDATE_FEED) own.webRequest.onBeforeRequest((details, answer) => answer({ cancel: !details.url.startsWith("https://") }));
    let ready = null;
    return { name, session: () => (ready ??= Promise.resolve(rules && own.setProxy(rules)).then(() => own)) };
  };
  const ways = [wayBy("the system's settings", "gallery-update")];
  const asked = proxyFrom(env);
  if (asked) ways.unshift(wayBy("the variables' proxy", "gallery-update-variables", { mode: "fixed_servers", proxyRules: asked.proxy, proxyBypassRules: asked.bypass }));
  else if (env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy) log("update: the proxy the variables name cannot be used here; the system's settings are followed");

  /**
   * What `ask(session, signal)` answers, by the way that worked last; when that one fails (an error, or a 407: the proxy wants a
   * sign-in) or has said nothing for `silent`, by the other too. The first answer counts: the way still asking is given up, and the
   * one that answered is the first to be asked from then on.
   */
  async function through(ask, signal) {
    const by = async (way, control) => {
      signal?.throwIfAborted();
      signal?.addEventListener("abort", () => control.abort(signal.reason), { once: true });
      const answer = await ask(await way.session(), control.signal);
      if (answer.status === 407) throw new Error("the proxy wants a sign-in");
      return { way, answer };
    };
    const [first, other] = ways;
    const controls = [new AbortController(), new AbortController()];
    const one = by(first, controls[0]);
    if (!other) return (await one).answer;
    let timer = null, failed = "it says nothing";
    const early = await Promise.race([one, new Promise((resolve) => { timer = setTimeout(resolve, silent); })]).catch((error) => { failed = error.message; });
    clearTimeout(timer);
    if (early) return early.answer;
    const { way, answer } = await Promise.any([one, by(other, controls[1])]).catch((error) => { throw error.errors.at(-1); });
    controls[way === first ? 1 : 0].abort();
    if (way !== ways[0]) {
      ways.reverse();
      log(`update: ${first.name}: ${failed}; ${way.name} from now on`);
    }
    return answer;
  }
  return {
    fetch: (url, init) => through((own, signal) => own.fetch(url, { ...init, signal }), init?.signal),
    hop: (url, init) => through((own, signal) => netHop({ request: (options) => net.request({ ...options, session: own }) })(url, { ...init, signal }), init?.signal),
  };
}

module.exports = { createUpdateNet, proxyFrom };
