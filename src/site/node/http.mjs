// Node's http, its server alone: no port is opened. A server that listens is kept here by its number, and src/site/browser/server.mjs hands it the
// requests of Gallery's own pages (ask); the answer is a Web Response's parts.
import { Buffer } from "./buffer.mjs";
import { EventEmitter } from "./events.mjs";
import { Readable, Stream } from "./stream.mjs";

const servers = new Map();
let ports = 8090;

export class IncomingMessage extends Readable {
  constructor({ method, url, headers, body, port }) {
    super();
    Object.assign(this, { method, url, headers, httpVersion: "1.1", complete: true, aborted: false });
    this.socket = Object.assign(new EventEmitter(), { localPort: port, localAddress: "127.0.0.1", remoteAddress: "127.0.0.1", remotePort: 50000, destroyed: false, setTimeout() {}, setNoDelay() {}, setKeepAlive() {}, destroy() { this.destroyed = true; } });
    this.connection = this.socket;
    if (body?.length) this.push(Buffer.from(body));
    this.push(null);
  }
  setTimeout() { return this; }
}
export class ServerResponse extends Stream {
  statusCode = 200; statusMessage = ""; headersSent = false; writableEnded = false; writableFinished = false; destroyed = false;
  #headers = new Map(); #head; #part;
  constructor(request, { head, part }) { super(); this.req = request; this.socket = request.socket; this.#head = head; this.#part = part; }
  setHeader(name, value) { this.#headers.set(name.toLowerCase(), Array.isArray(value) ? value.join(", ") : String(value)); return this; }
  getHeader(name) { return this.#headers.get(name.toLowerCase()); }
  hasHeader(name) { return this.#headers.has(name.toLowerCase()); }
  removeHeader(name) { this.#headers.delete(name.toLowerCase()); }
  getHeaders() { return Object.fromEntries(this.#headers); }
  writeHead(status, words, headers) {
    this.statusCode = status;
    for (const [name, value] of Object.entries((typeof words === "string" ? headers : words) ?? {})) if (value !== undefined) this.setHeader(name, value);
    this.flushHeaders();
    return this;
  }
  flushHeaders() {
    if (this.headersSent) return;
    this.headersSent = true;
    this.#head({ status: this.statusCode, headers: [...this.#headers] });
  }
  write(part, encoding) {
    if (this.destroyed || this.writableEnded) return false;
    this.flushHeaders();
    if (part?.length) this.#part(typeof part === "string" ? Buffer.from(part, typeof encoding === "string" ? encoding : "utf8") : part, false);
    return true;
  }
  end(part, encoding) {
    if (this.writableEnded || this.destroyed) return this;
    if (part?.length) this.write(part, encoding);
    this.flushHeaders();
    this.writableEnded = true;
    this.#part(null, true);
    queueMicrotask(() => { this.writableFinished = true; this.emit("finish"); this.#close(); });
    return this;
  }
  #closed = false;
  #close() { if (this.#closed) return; this.#closed = true; this.destroyed = true; this.emit("close"); }
  /** The page went away, or asked for no more. */
  gone() { this.req.aborted = true; this.req.emit("aborted"); this.req.socket.destroyed = true; this.req.emit("close"); this.#close(); }
  destroy() { if (!this.writableEnded) { this.writableEnded = true; this.#part(null, true); } this.#close(); return this; }
  cork() {} uncork() {} setTimeout() { return this; } setNoDelay() {} writeContinue() {}
}
class Server extends EventEmitter {
  keepAliveTimeout = 5000; headersTimeout = 60000; requestTimeout = 300000; listening = false;
  constructor(handler) { super(); if (handler) this.on("request", handler); }
  listen(port, host, done) {
    if (typeof port === "object" && port) ({ port, host } = port);
    const run = [port, host, done].findLast((each) => typeof each === "function");
    this.port = Number(port) || ++ports;
    if (run) this.once("listening", run);
    servers.set(this.port, this);
    this.listening = true;
    queueMicrotask(() => this.emit("listening"));
    return this;
  }
  address() { return this.listening ? { address: "127.0.0.1", family: "IPv4", port: this.port } : null; }
  close(done) { servers.delete(this.port); this.listening = false; queueMicrotask(() => { this.emit("close"); done?.(); }); return this; }
  closeAllConnections() {} closeIdleConnections() {} ref() { return this; } unref() { return this; } setTimeout() { return this; }
}
export const createServer = (options, handler) => new Server(typeof options === "function" ? options : handler);
/** The server listening on `port`, or undefined. */
export const serverAt = (port) => servers.get(port);
/** Request `asked` ({ method, url, headers, body }) handed to the server at `port`; its answer told to `sink` ({ head, part }). Returns what ends it. */
export function ask(port, asked, sink) {
  const request = new IncomingMessage({ ...asked, port });
  const response = new ServerResponse(request, sink);
  const server = servers.get(port);
  if (server) server.emit("request", request, response);
  else response.writeHead(502).end("no server");
  return () => response.gone();
}
export const request = () => { const none = Object.assign(new Stream(), { end() { queueMicrotask(() => none.emit("error", Object.assign(new Error("no network here"), { code: "ENETUNREACH" }))); return none; }, write() {}, destroy() {}, setTimeout() { return none; }, setHeader() {} }); return none; };
export const get = (...asked) => request(...asked).end();
export class Agent { destroy() {} }
export const STATUS_CODES = {};
export default { createServer, request, get, Agent, IncomingMessage, ServerResponse, STATUS_CODES };
