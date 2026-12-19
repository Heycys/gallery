// Old sidebars as 0.4.3 itself wrote them (its published package's shared/outline.mjs: moveDocument, addColumn and
// writeOutline, run on two workspaces of a scratch folder, the default one H and a registered one W), for the tests of the
// migration's reading of the old nesting (tests/unit/migrate.mjs; docs/folders.md "Migration"). Since 0.4.0 every registered
// workspace's tree is kept in the default workspace's .gallery/outline.json: W's column there holds its entries as
// "~<W's id>/<slug>", a column made in W's sidebar is one of H's groups with `owner` W's id, and W's own outline.json is
// whatever an older Gallery left there (here: written while W was the default workspace, out of date since).
//
//   H: h1 > h2 (its own column), h3 > h4 (a column made in its sidebar, 首页栏)
//   W: w1 > w2 > w3 and w6 (its column), w4 > w5 (a column made in its sidebar, 项目栏); its own file says w5 under w1, flat else
//
// The ids are those of the scratch folder's paths; withIds gives a copy naming the ids of a test's own folders instead.

/** The workspace ids the samples were written with: H's, W's. */
export const SAMPLE_IDS = Object.freeze({ home: "ws-e3897d", other: "ws-34be3d" });

/** H's .gallery/outline.json: the shared tree. */
export const SHARED_OUTLINE = Object.freeze({
  version: 2,
  children: { "": ["h1"], h1: ["h2"] },
  groups: [
    { id: "docs" },
    { id: "ws-34be3d", workspace: "ws-34be3d", children: { "": ["~ws-34be3d/w1", "~ws-34be3d/w6"], "~ws-34be3d/w1": ["~ws-34be3d/w2"], "~ws-34be3d/w2": ["~ws-34be3d/w3"] } },
    { id: "g-olyc", title: "项目栏", owner: "ws-34be3d", children: { "": ["~ws-34be3d/w4"], "~ws-34be3d/w4": ["~ws-34be3d/w5"] } },
    { id: "g-jbkm", title: "首页栏", owner: "ws-e3897d", children: { "": ["h3"], h3: ["h4"] } },
  ],
});

/** W's own .gallery/outline.json, out of date (written while it was the default workspace). */
export const OWN_OUTLINE_OF_OTHER = Object.freeze({
  version: 2,
  children: { "": ["w1", "w2", "w3", "w4", "w6"], w1: ["w5"] },
  groups: [{ id: "docs" }, { id: "ws-e3897d", workspace: "ws-e3897d", children: { "": ["~ws-e3897d/h1", "~ws-e3897d/h2", "~ws-e3897d/h3", "~ws-e3897d/h4"] } }],
});

/** What 0.4.3's own read of each sidebar was (outlineAndFile's children, its column top keys ":<id>"): the truth the migration keeps. */
export const READ_BY_043 = Object.freeze({
  home: { "": ["h1"], ":ws-34be3d": ["~ws-34be3d/w1", "~ws-34be3d/w6"], ":g-olyc": ["~ws-34be3d/w4"], ":g-jbkm": ["h3"], h1: ["h2"], "~ws-34be3d/w1": ["~ws-34be3d/w2"], "~ws-34be3d/w2": ["~ws-34be3d/w3"], "~ws-34be3d/w4": ["~ws-34be3d/w5"], h3: ["h4"] },
  other: { ":ws-e3897d": ["~ws-e3897d/h1"], "": ["w1", "w6"], ":g-olyc": ["w4"], ":g-jbkm": ["~ws-e3897d/h3"], "~ws-e3897d/h1": ["~ws-e3897d/h2"], w1: ["w2"], w2: ["w3"], w4: ["w5"], "~ws-e3897d/h3": ["~ws-e3897d/h4"] },
});

/** The titles of the samples' documents. */
export const SAMPLE_TITLES = Object.freeze({ h1: "首页甲", h2: "首页乙", h3: "首页丙", h4: "首页丁", w1: "方案", w2: "调研", w3: "访谈", w4: "预算", w5: "明细", w6: "附录" });

/** A deep copy of `value` with the samples' ids named `ids` ({ home, other }) instead. */
export function withIds(value, ids) {
  const text = JSON.stringify(value).replaceAll(SAMPLE_IDS.home, "\u0000home").replaceAll(SAMPLE_IDS.other, "\u0000other");
  return JSON.parse(text.replaceAll("\u0000home", ids.home).replaceAll("\u0000other", ids.other));
}
