import { existsSync } from "node:fs";
import path from "node:path";
import { globalPlaces } from "../shared/gallery-paths.mjs";
import { inLanguage, told } from "../shared/i18n/index.mjs";
import { NATIVE_THEME, SHIPPED_FILE, iconThemeList, iconThemesDirectory } from "../shared/icon-themes.mjs";
import { findPreviewServer } from "../shared/preview-server.mjs";
import { createIconThemes } from "../server/icon-themes.mjs";
import { appCommand } from "./app-command.mjs";
import { commandArguments, UsageError } from "./arguments.mjs";

// gallery icon-theme list [--json] | import <file.vsix> [--use] | use <theme> | off | remove <theme> (./usage.mjs): the file icon
// themes of 设置 › 组件列表 › 文件图标 for an Agent the user asks (docs/workbench.md "File icon themes"): Gallery 原生 (id gallery,
// Gallery's own icons) and the themes imported from VS Code extensions (src/server/icon-themes.mjs reads a .vsix, a zip or an
// extension's folder: their resources, never their code). One is used at a time; `off` goes back to Gallery 原生. Each change goes
// through the running server when there is one (./app-command.mjs: POST icon-themes, icon-theme-install; an open workbench and its
// settings follow at once), else the same code here (settings.json of the data folder, icon-themes/ of the asset folder, which a
// server started later reads). A theme is named by its id or its name (any case). Exits 0 done; 1 when a theme is not there or a
// package imports none; 2 for a mistake in the command line.

/** What a refusal or a failed answer says, in English. */
const answerSaid = (answer) => inLanguage("en", () => told(answer)) ?? answer?.message ?? answer?.reason ?? "no answer";

const failed = (what, answer) => {
  console.error(`${what}: ${answerSaid(answer)}`);
  process.exit(1);
};

// A change through the running server when it takes it, else here: the service's answer ({ ok: true, …the list } or a refusal).
async function change(name, body, local) {
  const server = await findPreviewServer();
  const answer = server ? await appCommand(server, body, name) : null;
  if (answer) return answer;
  try {
    return { ok: true, ...(await local(createIconThemes())) };
  } catch (error) {
    if (!error.code) throw error;
    return { ok: false, reason: error.code, message: error.message, ...(typeof error.text === "string" && Array.isArray(error.values) ? { text: error.text, values: error.values } : {}) };
  }
}

// The theme Gallery ships comes a moment after a server's first start ever (src/server/icon-themes.mjs bringShippedIconThemes): waited
// for while the running server says it is on its way, so that a list and a theme named right after gallery open are as they will be.
async function settled() {
  if (existsSync(path.join(iconThemesDirectory(), SHIPPED_FILE))) return;
  const server = await findPreviewServer();
  for (const until = Date.now() + 60_000; server && Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 100))) {
    const listed = await fetch(`http://127.0.0.1:${server.port}/__gallery/workspace/icon-themes`, { signal: AbortSignal.timeout(5000) }).then((response) => response.json()).catch(() => null);
    if (!listed?.arriving) return;
  }
}

// The theme `name` names (its id, or its name in any case): its id, or null.
function themeNamed(name) {
  const wanted = String(name).trim().toLowerCase();
  if (wanted === NATIVE_THEME || wanted === "gallery 原生" || wanted === "native") return NATIVE_THEME;
  const { themes } = iconThemeList();
  return (themes.find((theme) => theme.id === wanted) ?? themes.find((theme) => theme.label.toLowerCase() === wanted))?.id ?? null;
}

// What a theme holds that is not shown, in a line (none: "").
function uncoveredLine(uncovered = {}) {
  const parts = [];
  if (uncovered.fonts) parts.push(`${uncovered.fonts} icon${uncovered.fonts === 1 ? "" : "s"} drawn with a font character`);
  if (uncovered.masks) parts.push(`${uncovered.masks} icon${uncovered.masks === 1 ? "" : "s"} drawn with a mask`);
  if (uncovered.missing) parts.push(`${uncovered.missing} picture${uncovered.missing === 1 ? "" : "s"} not in the package`);
  const shown = parts.length ? `Not shown: ${parts.join(", ")} (Gallery's own icon stands in).` : "";
  const script = uncovered.script ? "The extension's own code is never run: icons it makes as it runs (its settings, its generated variants) are not covered." : "";
  return [shown, script].filter(Boolean).join(" ");
}

function printList(listed, json) {
  if (json) {
    console.log(JSON.stringify({ folder: path.join(globalPlaces().assets, "icon-themes"), ...listed }, null, 2));
    return;
  }
  for (const theme of listed.themes) {
    const used = theme.id === listed.current ? "  (in use)" : "";
    const what = theme.builtin ? "Gallery's own icons" : `from ${theme.extension?.displayName || theme.extension?.id || theme.source || "an extension"}${theme.version ? ` ${theme.version}` : ""}, ${theme.icons} icons`;
    console.log(`  ${theme.id}  ${theme.label}  ${what}${used}`);
  }
  if (listed.missing) console.log(`The theme the settings name, ${listed.missing}, is no longer there: Gallery 原生 is used.`);
  console.log("下一步：gallery icon-theme use <主题> 换一套；gallery icon-theme import <file.vsix> 导入 VS Code 的文件图标主题。");
}

async function importTheme(positional, options) {
  if (positional.length !== 1) throw new UsageError("Name one package: gallery icon-theme import <file.vsix> (a .vsix, a .zip or an extension's folder).");
  const source = path.resolve(positional[0]);
  const use = options.has("--use");
  const answer = await change("icon-theme-install", { path: source, use }, (themes) => themes.install({ path: source, use }));
  if (!answer.ok) failed("Not imported", answer);
  for (const theme of answer.imported.themes) {
    console.log(`${theme.did === "updated" ? "Updated" : "Imported"} the file icon theme ${theme.label} (${theme.id}): ${theme.icons} icons.`);
    const note = uncoveredLine(theme.uncovered);
    if (note) console.log(note);
  }
  for (const skipped of answer.imported.skipped ?? []) console.log(`Skipped: ${inLanguage("en", () => told(skipped)) ?? skipped.message}`);
  const current = answer.themes.find((theme) => theme.id === answer.current);
  console.log(use ? `In use: ${current?.label ?? answer.current}.` : `Still in use: ${current?.label ?? answer.current}. gallery icon-theme use ${answer.imported.themes[0].id} uses the new one.`);
}

async function useTheme(id) {
  const answer = await change("icon-themes", { use: id }, (themes) => themes.use(id));
  if (!answer.ok) failed("Not changed", answer);
  const current = answer.themes.find((theme) => theme.id === answer.current);
  console.log(`File icons: ${current?.label ?? answer.current} is in use. The sidebar and the tabs of an open Gallery follow it.`);
}

async function removeTheme(id) {
  const answer = await change("icon-themes", { remove: id }, (themes) => themes.remove(id));
  if (!answer.ok) failed("Not removed", answer);
  const current = answer.themes.find((theme) => theme.id === answer.current);
  console.log(`Removed the file icon theme ${id}. In use: ${current?.label ?? answer.current}.`);
}

export async function run(argv) {
  const [action, ...rest] = argv;
  if (action === "list") {
    const { positional, options } = commandArguments({ options: ["--json"], argv: rest });
    if (positional.length) throw new UsageError("gallery icon-theme list takes no arguments.");
    await settled();
    return printList(iconThemeList(), options.has("--json"));
  }
  if (action === "import") {
    const { positional, options } = commandArguments({ options: ["--use"], argv: rest });
    return importTheme(positional, options);
  }
  if (action === "use" || action === "remove") {
    const { positional } = commandArguments({ argv: rest });
    if (positional.length !== 1) throw new UsageError(`Name one theme: gallery icon-theme ${action} <theme> (its id or its name: gallery icon-theme list says each).`);
    await settled();
    const id = themeNamed(positional[0]);
    if (!id) {
      console.error(`No file icon theme ${positional[0]}: gallery icon-theme list says each.`);
      process.exit(1);
    }
    return action === "use" ? useTheme(id) : removeTheme(id);
  }
  if (action === "off") {
    const { positional } = commandArguments({ argv: rest });
    if (positional.length) throw new UsageError("gallery icon-theme off takes no arguments.");
    return useTheme(NATIVE_THEME);
  }
  throw new UsageError(action ? `No such action: icon-theme ${action} (list, import, use, off, remove).` : "Say what to do: gallery icon-theme list, import <file.vsix>, use <theme>, off or remove <theme>.");
}
