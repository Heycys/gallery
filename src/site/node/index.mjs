// Which stand-in answers for which of Node's modules in the browser's bundle of Gallery's server.
export const NODE = {
  fs: "fs.mjs", "fs/promises": "fs-promises.mjs", path: "path.mjs", "path/posix": "path.mjs", crypto: "crypto.mjs", buffer: "buffer.mjs", events: "events.mjs",
  stream: "stream.mjs", "stream/promises": "stream-promises.mjs", http: "http.mjs", worker_threads: "worker_threads.mjs", zlib: "zlib.mjs",
  ...Object.fromEntries(["os", "child_process", "url", "util", "v8", "vm", "module", "async_hooks", "dns", "dns/promises", "net", "tls", "https", "timers/promises", "string_decoder", "perf_hooks"].map((name) => [name, "rest.mjs"])),
};
