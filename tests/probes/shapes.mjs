// The made-up folders the scale probes measure with (folders-scale.mjs shapes, names-scale.mjs --shape): `project`, a project of data
// (32,680 folders three and four deep, 58,720 small files), `desktop`, forty projects in one folder (100,000 folders, 300,000 files), and
// `flat`, 100,000 files in one folder. Every name made up here, the same each time; of a file its name alone.
const pad = (value, width) => String(value).padStart(width, "0");
const PEOPLE = ["amber", "birch", "cedar", "delta", "ember", "fjord", "grove", "harbor"];
const THINGS = ["notes", "report", "draft", "table", "sketch", "index", "sample", "result", "周报", "记录", "设计", "清单"];
const KINDS = [[8, "md"], [22, "json"], [10, "txt"], [4, "csv"], [1, "yaml"], [20, "py"], [15, "ts"], [14, "png"], [6, ""]]; // of a hundred files, a desktop's
const kindAt = (at) => {
  let left = (at * 37) % 100;
  for (const [share, kind] of KINDS) if ((left -= share) < 0) return kind;
  return "";
};
const named = (at, kind) => `${THINGS[at % THINGS.length]}-${pad(at, 6)}${kind ? `.${kind}` : ""}`;
/** The folders and files of a shape (posix, a folder after the one above it): { dirs, files }; `scale`: a share of them. */
export function shapeOf(shape, scale = 1) {
  const some = (count) => Math.max(1, Math.round(count * scale));
  const dirs = [];
  const files = [];
  if (shape === "flat") {
    dirs.push("flat");
    for (let at = 0; at < some(100_000); at++) files.push(`flat/${named(at, kindAt(at))}`);
  } else if (shape === "project") {
    for (let batch = 0; batch < 4; batch++) {
      const top = `runs/batch-${batch}/output/cases`;
      dirs.push(...(batch ? [] : ["runs"]), `runs/batch-${batch}`, `runs/batch-${batch}/output`, top, `runs/batch-${batch}/scores`);
      for (let at = 0; at < some(2534); at++) files.push(`runs/batch-${batch}/scores/score-${pad(at, 5)}.json`);
      for (let at = 0; at < some(2658); at++) {
        const dir = `${top}/case-${pad(at, 5)}`;
        dirs.push(dir, `${dir}/attempt-1`, `${dir}/attempt-1/logs`);
        files.push(`${dir}/answer.json`, `${dir}/attempt-1/result.json`, `${dir}/attempt-1/logs/run.txt`, `${dir}/attempt-1/logs/trace.txt`);
      }
    }
    for (let at = 0; dirs.length < some(32_680); at++) {
      if (at % 20 === 0) dirs.push(`part-${pad(at / 20, 3)}`);
      dirs.push(`part-${pad(Math.floor(at / 20), 3)}/${PEOPLE[at % PEOPLE.length]}-${pad(at, 4)}`);
    }
    const own = dirs.filter((dir) => dir.startsWith("part-"));
    for (let at = 0; files.length < some(58_720); at++) files.push(`${own[at % own.length]}/${named(at, at % 9 ? kindAt(at) : "md")}`);
  } else if (shape === "desktop") {
    // forty projects of 2,499 folders, each folder with six below it at most, three files a folder.
    const count = some(2499);
    for (let project = 0; project < 40; project++) {
      const base = `${PEOPLE[project % PEOPLE.length]}-${pad(project, 2)}`;
      const own = [base];
      dirs.push(base);
      for (let at = 1; at <= count; at++) {
        const dir = `${own[Math.floor((at - 1) / 6)]}/${THINGS[at % THINGS.length]}-${pad(at, 4)}`;
        own.push(dir);
        dirs.push(dir);
      }
      for (const [at, dir] of own.entries()) for (let file = 0; file < 3; file++) files.push(`${dir}/${named(at * 3 + file, kindAt(project * 7 + at * 3 + file))}`);
    }
  } else throw new Error(`no shape ${shape}: project, desktop or flat`);
  return { dirs, files };
}
