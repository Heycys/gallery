import fs from "node:fs";

// the records a measurement run kept (--json), one line each; `--lost` only those that lost an untouched unit or were refused.
const [file, ...rest] = process.argv.slice(2);
const records = JSON.parse(fs.readFileSync(file, "utf8"));
for (const r of records) {
  if (rest.includes("--lost") && !(r.lostInplace > 0 || r.refused || r.error || r.sameView === false)) continue;
  if (r.session) { console.log(`${r.doc} ${r.label} | session lines ${r.inplace.lines} bytes ${r.inplace.bytes}`); continue; }
  if (r.error) { console.log(`${r.doc} ${r.label} | ERROR ${r.error}`); continue; }
  console.log(`${r.doc} ${r.label} | ${r.steps?.join(" ") ?? ""} | lines ${r.whole.lines} -> ${r.inplace?.lines ?? "-"} | lost ${r.lostInplace}/${r.lostWhole} of ${r.untouched} | ${r.refused ? `REFUSED ${r.refused} ${JSON.stringify(r.refusedAt)}` : ""}${r.sameView === false ? " VIEW DIFFERS" : ""} ${r.ms}ms`);
}
