// A disk that does not answer (a network drive gone), for the tests of the search's worker (tests/unit/search-index.mjs, folder-looks.mjs):
// while HELD_STAT is set, node:fs's promises.stat of what is at or below that path waits until it is another or none, HELD_STAT_ASKED how
// many wait. Loaded with node --import: a worker loads it from process.execArgv and shares the environment, so the test says when. Without
// it nothing is changed.
import fs from "node:fs";
import path from "node:path";

const own = fs.promises.stat;
const under = (target) => {
  const held = process.env.HELD_STAT;
  return Boolean(held) && (String(target) === held || String(target).startsWith(held + path.sep));
};
let asked = 0;
fs.promises.stat = async function held(target, ...rest) {
  if (under(target)) {
    process.env.HELD_STAT_ASKED = String(++asked);
    while (under(target)) await new Promise((resolve) => setTimeout(resolve, 10));
    process.env.HELD_STAT_ASKED = String(--asked);
  }
  return own.call(this, target, ...rest);
};
