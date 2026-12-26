// What only an export, a conversion or a copy as rich text asks for (jsdom with it): a bundle of its own, fetched then (./start.mjs).
// Its modules are its own, as a thread's are in Gallery; the disk and the language are the server's (site:shared).
export * as readView from "../../transfer/read-view.mjs";
export { default as worker } from "../../transfer/worker.mjs";
