// Excel asked by the units (sheet-shown-excel.mjs): whether it can be (this machine has it, and no window of it is open), and what it shows.
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const has = (command, args, words) => {
  try {
    return words.test(execFileSync(command, args, { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return false;
  }
};

/** Why Excel is not asked here, or null. */
export const noExcel = () =>
  process.platform !== "win32" ? "no Windows here" : !has("reg", ["query", "HKCR\\Excel.Application\\CLSID"], /\{/) ? "no Excel on this machine"
    : has("powershell.exe", ["-NoProfile", "-Command", "@(Get-Process excel -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }).Count"], /[1-9]/) ? "an Excel is open: left alone" : null;

/**
 * What Excel shows of `files` ([{ name, bytes, ask: [{ sheet, cells: ["A1", …] }] }]) put into the new folder `dir`: Map(name → { opens
 * (true, or what it said), cells: Map("sheet!A1" → what shown.ps1 writes of it) }).
 */
export async function shownByExcel(dir, files) {
  const own = path.join(dir, "own"); // what Excel leaves of its own
  const asked = path.join(dir, "asked");
  await fs.mkdir(own, { recursive: true });
  await fs.mkdir(asked);
  for (const { name, bytes, ask } of files) {
    await fs.writeFile(path.join(asked, `${name}.xlsx`), bytes);
    await fs.writeFile(path.join(asked, `${name}.ask.json`), JSON.stringify(ask));
  }
  const said = execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "shown.ps1"), "-Folder", asked], { encoding: "utf8", windowsHide: true, timeout: 300_000, env: { ...process.env, TEMP: own, TMP: own } });
  const out = new Map();
  for (const { name } of files) {
    const answer = await fs.readFile(path.join(asked, `${name}.json`), "utf8").then(JSON.parse, () => {
      throw new Error(`Excel gave no answer for ${name}: ${said}`);
    });
    out.set(name, { opens: answer.opens, cells: new Map((answer.cells ?? []).map((cell) => [`${cell.sheet}!${cell.a}`, cell])) });
  }
  return out;
}
