import "./workspace-env.mjs";
import assert from "node:assert/strict";
import http from "node:http";
import { frameable } from "../../src/editor/unfurl.mjs";
import { ownAddress } from "../../src/shared/web-links.mjs";

// Whether a web page may be shown in a frame (an embed block, a web page of an extension's entry): src/editor/unfurl.mjs frameable,
// the anonymous look at its headers the workbench and the page editor ask before they frame it (POST workspace/frameable,
// edit/frameable), and src/shared/web-links.mjs ownAddress, this Gallery's own address, which no frame with the web sandbox's
// allow-same-origin and scripts is given (the workbench's own page could reach the workbench through it; the command's answer
// "own" is tests/unit/app-host.mjs's). Moved here from the web links' units (tests/unit/web-link-loading.mjs and web-links.mjs,
// gone with the sidebar's web links in 5a-G), the security review of 5a-G finding these two had no test left.

// ---------- this Gallery's own address ----------
assert.ok(ownAddress("http://127.0.0.1:4317/#x", 4317) && ownAddress("http://localhost:4317/", "4317") && ownAddress("http://[::1]:4317/", 4317));
assert.ok(!ownAddress("http://127.0.0.1:4318/", 4317), "another port is another origin");
assert.ok(!ownAddress("https://example.com/", 443) && !ownAddress("not a url", 1));
// No port written: the scheme's (80, 443), on any of the names.
assert.ok(ownAddress("http://[::1]/", 80) && ownAddress("https://[::1]/a", 443) && !ownAddress("http://[::1]/", 4317), "[::1] with no port: the scheme's");
assert.ok(ownAddress("http://0.0.0.0:4317/", 4317) && ownAddress("http://0.0.0.0/", 80) && !ownAddress("http://0.0.0.0:4318/", 4317), "0.0.0.0 (this computer, as a browser reaches it)");
assert.ok(ownAddress("http://LOCALHOST:4317/", 4317), "a name in capitals");

// ---------- a page's headers: whether it lets frames show it ----------
const site = http.createServer((request, response) => {
  const headers = { "Content-Type": "text/html; charset=utf-8" };
  if (request.url === "/redirect") { response.writeHead(302, { Location: "/login" }); response.end(); return; }
  if (request.url === "/deny") headers["X-Frame-Options"] = "DENY";
  if (request.url === "/deny-twice") headers["X-Frame-Options"] = ["SAMEORIGIN", "SAMEORIGIN"];
  if (request.url === "/policy-wins") Object.assign(headers, { "X-Frame-Options": "DENY", "Content-Security-Policy": "frame-ancestors *" });
  if (request.url === "/allowlist") headers["Content-Security-Policy"] = "frame-ancestors https://gallery.example";
  if (request.url === "/self") headers["Content-Security-Policy"] = "frame-ancestors 'self'";
  if (request.url === "/yuque-policy") headers["Content-Security-Policy"] = ["script-src 'self'; report-uri /r/csp/report", "frame-ancestors 'self'"];
  if (request.url === "/two-policies") headers["Content-Security-Policy"] = "frame-ancestors *, frame-ancestors 'none'";
  if (request.url === "/two-policies-reversed") headers["Content-Security-Policy"] = "frame-ancestors 'none', frame-ancestors *";
  if (request.url === "/duplicate-directive") headers["Content-Security-Policy"] = "frame-ancestors *; frame-ancestors 'none'";
  if (request.url === "/report-only") headers["Content-Security-Policy-Report-Only"] = "frame-ancestors 'none'";
  if (request.url === "/unauthorized") headers["X-Frame-Options"] = "DENY";
  response.writeHead(request.url === "/unauthorized" ? 401 : request.url === "/error" ? 503 : 200, headers);
  response.end("<title>页面</title>");
});
await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${site.address().port}`;
try {
  // A login's answer (401, or sent on to a login page) says nothing of the reader's own: left to the browser.
  assert.deepEqual(await frameable(`${base}/unauthorized`), { frameable: true, reason: "auth" });
  assert.deepEqual(await frameable(`${base}/redirect`), { frameable: true, reason: "auth" });
  assert.deepEqual(await frameable(`${base}/ok`), { frameable: true });
  assert.deepEqual(await frameable(`${base}/deny`), { frameable: false, reason: "x-frame-options" });
  assert.deepEqual(await frameable(`${base}/deny-twice`), { frameable: false, reason: "x-frame-options" }, "a header sent twice reaches us joined by a comma");
  assert.deepEqual(await frameable(`${base}/self`), { frameable: false, reason: "frame-ancestors" });
  // Each policy applies (two headers, or two joined by a comma, either way round): a permissive one undoes no other's refusal.
  for (const route of ["/yuque-policy", "/two-policies", "/two-policies-reversed"]) assert.deepEqual(await frameable(base + route), { frameable: false, reason: "frame-ancestors" }, route);
  // A directive written twice in one policy: the first counts; a Report-Only policy enforces nothing.
  for (const route of ["/duplicate-directive", "/report-only"]) assert.deepEqual(await frameable(base + route), { frameable: true }, route);
  assert.deepEqual(await frameable(`${base}/policy-wins`), { frameable: true }, "frame-ancestors over X-Frame-Options");
  assert.deepEqual(await frameable(`${base}/allowlist`), { frameable: true, reason: "unknown" }, "an allowlist: the browser knows its ancestors, not we");
  assert.deepEqual(await frameable(`${base}/error`), { frameable: true, reason: "unknown" }, "an error: nothing said");
  assert.deepEqual(await frameable("javascript:alert(1)"), { frameable: false, reason: "url" }, "no web address");
} finally {
  await new Promise((resolve) => site.close(resolve));
}
console.log("Checked whether a web page may be framed: this Gallery's own address (its names, [::1] and 0.0.0.0, a port written or the scheme's), and a page's headers (X-Frame-Options sent twice, frame-ancestors over it, each of two policies either way round, a directive written twice, Report-Only enforcing nothing, an allowlist and an error unknown, a login's answer auth).");
