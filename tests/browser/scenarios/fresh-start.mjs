import fs from "node:fs/promises";
import path from "node:path";

// The scenarios that start the studio's server again as a first start of the unified folders, a default folder of their own
// (GALLERY_DEFAULT_WORKSPACE): the studio's data folder holds its own registrations (harness.mjs resetFolder: folders.json, its
// folder's state under folders/, settings.json with the default folder's mark of the studio's folder), which such a start would
// keep (the mark there: no 我的文档 made of the scenario's folder; the studio's folder a column of its own). asideStudio(t) gives
// { aside, back }, each the `between` of a t.restart (done while no server runs, none holding those files): `aside` puts them away,
// `back` puts them back (the scenario's own registrations taken away first). The next scenario's reset writes them anew in any
// case.
const OWN = ["folders.json", "folders", "settings.json"];

export function asideStudio(t) {
  const data = path.join(t.root, "data");
  const away = path.join(t.root, "aside-studio");
  return {
    async aside() {
      await fs.rm(away, { recursive: true, force: true, maxRetries: 5 });
      await fs.mkdir(away, { recursive: true });
      for (const name of OWN) await fs.rename(path.join(data, name), path.join(away, name)).catch((error) => { if (error.code !== "ENOENT") throw error; });
    },
    async back() {
      for (const name of OWN) {
        await fs.rm(path.join(data, name), { recursive: true, force: true, maxRetries: 5 });
        await fs.rename(path.join(away, name), path.join(data, name)).catch((error) => { if (error.code !== "ENOENT") throw error; });
      }
      await fs.rm(away, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}
