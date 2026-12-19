import path from "node:path";
import { dataDirectory } from "./gallery-paths.mjs";

// A service belongs to a Gallery data directory, never to a document storage directory.
export function serviceLocation() {
  const data = dataDirectory();
  return {
    data,
    serverFile: path.join(data, "server.json"),
    lastPortFile: path.join(data, "last-port"),
    serverLog: path.join(data, "logs", "server.log"),
  };
}
