// What a process holds in a later heap snapshot that it did not hold in an earlier one (two .heapsnapshot files, node:v8
// writeHeapSnapshot's, as tests/probes/md-save-memory.mjs --snaps writes them): the objects made after the first snapshot and
// alive in the second (a node id past the first's last: V8 numbers objects as it first reports them), by kind and name, their
// count and their own bytes; who holds them (each new object counted to the first object older than the first snapshot above it on
// its shortest path from the roots: the bytes each such holder gained, and its own path from the roots); and for the largest
// kinds, the shortest path to the largest of each (each line the edge from the line above, and what it leads to).
// Not part of kit:check, run by hand:
//   node --max-old-space-size=4096 tests/probes/heap-diff.mjs <before.heapsnapshot> <after.heapsnapshot> [--top 30] [--paths 6]
import fs from "node:fs";

const [beforeFile, afterFile] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : Number(process.argv[at + 1]);
};
const TOP = flag("--top", 30);
const PATHS = flag("--paths", 6);
const MB = 2 ** 20;

function load(file) {
  const snapshot = JSON.parse(fs.readFileSync(file, "utf8"));
  const { node_fields: nodeFields, node_types: [nodeTypes], edge_fields: edgeFields, edge_types: [edgeTypes] } = snapshot.snapshot.meta;
  const N = nodeFields.length;
  const E = edgeFields.length;
  const field = (name) => nodeFields.indexOf(name);
  const [TYPE, NAME, ID, SELF, EDGES] = ["type", "name", "id", "self_size", "edge_count"].map(field);
  const [EDGE_TYPE, EDGE_NAME, EDGE_TO] = ["type", "name_or_index", "to_node"].map((name) => edgeFields.indexOf(name));
  const { nodes, edges, strings } = snapshot;
  const count = nodes.length / N;
  const firstEdge = new Uint32Array(count + 1);
  for (let at = 0, edge = 0; at < count; at++) {
    firstEdge[at] = edge;
    edge += nodes[at * N + EDGES] * E;
  }
  firstEdge[count] = edges.length;
  return {
    count, nodes, edges, strings, N, E, firstEdge, nodeTypes, edgeTypes,
    type: (at) => nodeTypes[nodes[at * N + TYPE]],
    name: (at) => strings[nodes[at * N + NAME]],
    id: (at) => nodes[at * N + ID],
    self: (at) => nodes[at * N + SELF],
    edgesOf: function* (at) {
      for (let edge = firstEdge[at]; edge < firstEdge[at + 1]; edge += E) {
        const type = edgeTypes[edges[edge + EDGE_TYPE]];
        const raw = edges[edge + EDGE_NAME];
        yield { type, name: type === "element" || type === "hidden" ? raw : strings[raw], to: edges[edge + EDGE_TO] / N };
      }
    },
  };
}

const kindOf = (heap, at) => {
  const type = heap.type(at);
  const name = heap.name(at);
  if (type === "object" || type === "closure" || type === "native") return `${type} ${name.slice(0, 80)}`;
  return `(${type})`;
};

let before = load(beforeFile);
let lastId = 0;
for (let at = 0; at < before.count; at++) lastId = Math.max(lastId, before.id(at));
const beforeTotal = Array.from({ length: before.count }, (_, at) => before.self(at)).reduce((a, b) => a + b, 0);
const beforeCount = before.count;
before = null; // (two snapshots of a few hundred MB each: the first let go before the second is read)
const after = load(afterFile);
let afterTotal = 0;
const groups = new Map(); // kind -> { count, bytes, nodes: [at] }
for (let at = 0; at < after.count; at++) {
  afterTotal += after.self(at);
  if (after.id(at) <= lastId) continue;
  const kind = kindOf(after, at);
  const group = groups.get(kind) ?? groups.set(kind, { count: 0, bytes: 0, nodes: [] }).get(kind);
  group.count++;
  group.bytes += after.self(at);
  // The largest few of each kind (what a path is shown to).
  if (group.nodes.length < 8) group.nodes.push(at);
  else {
    const least = group.nodes.reduce((low, each, index) => (after.self(each) < after.self(group.nodes[low]) ? index : low), 0);
    if (after.self(at) > after.self(group.nodes[least])) group.nodes[least] = at;
  }
}
const made = [...groups.values()].reduce((sum, group) => sum + group.bytes, 0);
console.log(`before: ${beforeCount} objects, ${(beforeTotal / MB).toFixed(1)} MB; after: ${after.count} objects, ${(afterTotal / MB).toFixed(1)} MB; made between and alive after: ${(made / MB).toFixed(1)} MB`);
const ranked = [...groups].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, TOP);
for (const [kind, group] of ranked) console.log(`${(group.bytes / MB).toFixed(2).padStart(9)} MB ${String(group.count).padStart(9)}  ${kind}`);

// The shortest path from the roots (node 0, the synthetic root) to some of the largest new objects, weak edges left out.
if (PATHS > 0) {
  const parent = new Int32Array(after.count).fill(-1);
  const via = new Array(after.count);
  parent[0] = 0;
  let queue = [0];
  while (queue.length) {
    const next = [];
    for (const at of queue) {
      for (const edge of after.edgesOf(at)) {
        if (edge.type === "weak" || parent[edge.to] !== -1) continue;
        parent[edge.to] = at;
        via[edge.to] = edge;
        next.push(edge.to);
      }
    }
    queue = next;
  }
  const pathOf = (at) => {
    const steps = [];
    for (let node = at; node !== 0 && steps.length < 40; node = parent[node]) {
      if (parent[node] === -1) return "(unreachable from the roots)";
      steps.push(`${via[node] ? `-[${via[node].type} ${String(via[node].name).slice(0, 40)}]-> ` : ""}${kindOf(after, node)}`);
    }
    return ["(the roots)", ...steps.reverse()].join("\n      ");
  };
  // The holders: the first old object above each new one (by the paths above), with the bytes of all the new ones under it.
  const isNew = (at) => after.id(at) > lastId;
  const holders = new Map(); // old node -> { bytes, count }
  for (let at = 0; at < after.count; at++) {
    if (!isNew(at) || parent[at] === -1) continue;
    let up = parent[at];
    for (let steps = 0; up !== 0 && isNew(up) && steps < 10_000; steps++) up = parent[up];
    const held = holders.get(up) ?? holders.set(up, { bytes: 0, count: 0 }).get(up);
    held.bytes += after.self(at);
    held.count++;
  }
  console.log("\nwho holds them (the first object older than the first snapshot above them):");
  for (const [holder, held] of [...holders].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, PATHS)) {
    console.log(`\n${(held.bytes / MB).toFixed(1)} MB in ${held.count} objects under:\n      ${pathOf(holder)}`);
  }
  console.log("\nthe largest of each kind:");
  for (const [kind, group] of ranked.slice(0, PATHS)) {
    const biggest = [...group.nodes].sort((a, b) => after.self(b) - after.self(a))[0];
    console.log(`\n${kind} (${(after.self(biggest) / 1024).toFixed(1)} KB, of ${group.count}):\n      ${pathOf(biggest)}`);
  }
}
