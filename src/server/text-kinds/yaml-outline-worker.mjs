import { parentPort } from "node:worker_threads";
import { yamlOutline } from "../../formats/yaml/outline.mjs";

// The worker a YAML's outline is read in (./yaml.mjs, MF-8's recheck): one job { id, text } at a time, answered { id, answer }
// (yamlOutline's, within the page's budget YAML_BUDGET), or { id, answer: null } when the reading threw (never expected). Its
// heap is held and it is ended after a while (./yaml.mjs), so that whatever the `yaml` package makes of a text past what the
// budget counts ends this thread, never the server.
parentPort.on("message", async ({ id, text }) => {
  let answer = null;
  try {
    answer = await yamlOutline(text);
  } catch {}
  parentPort.postMessage({ id, answer });
});
