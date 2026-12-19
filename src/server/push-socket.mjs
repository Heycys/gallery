import { createHash } from "node:crypto";

// A WebSocket that only says lines of text to the page that opened it (RFC 6455, the server's half): a file panel's stream of its
// file's versions (./embed-file.mjs, docs/folders.md "A file in the embed"). An EventSource held one of the browser's connections
// of the page's origin the whole time, and a browser keeps at most six of them to one host and port: a host's sixth file panel
// left none for any request, and every panel's saves, reads, drafts and pages waited forever (the review of H16, 2026-12-16). A
// WebSocket's connection is not one of those six.
//   acceptSocket(request, socket, head)   the handshake answered (101) and the socket's sink: { write(line), end(code, reason),
//                                         destroyed, onClose(run) }, or null where the request is no WebSocket's (answered 400)
//   refuseUpgrade(socket, status)         an answer of no body to a request the server will not take, the socket closed
// What the page sends is read only as far as the protocol asks: its close (answered, the socket ended), its ping (answered with a
// pong), anything else dropped; a frame past FRAME_MOST bytes, or one not masked, ends it (1009, 1002). The page's side ended with
// no close said (a TCP FIN alone: its process killed on macOS or Linux) ends it here too: a socket of Node's HTTP server keeps its
// own side open past the other's end (allowHalfOpen), which left such a stream open for ever, its page never gone (an event stream's
// HTTP server ended it; the second review of H16).

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const FRAME_MOST = 4096;
const END_WAIT = 1000;
const STATUS = { 400: "Bad Request", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed" };

/** The answer of no body to an upgrade the server will not take (`status`), the socket closed. */
export function refuseUpgrade(socket, status = 400) {
  try {
    socket.end(`HTTP/1.1 ${status} ${STATUS[status] ?? "Bad Request"}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } catch {}
  setTimeout(() => socket.destroy(), END_WAIT).unref?.();
}

// A frame of `payload` (a Buffer) of opcode `op`, unmasked (the server's), whole (FIN).
function frameOf(op, payload) {
  const length = payload.length;
  const head = length < 126 ? Buffer.from([0x80 | op, length]) : length < 65536 ? Buffer.from([0x80 | op, 126, length >> 8, length & 255]) : Buffer.alloc(10);
  if (length >= 65536) {
    head[0] = 0x80 | op;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([head, payload]);
}
const closeFrame = (code, reason = "") => {
  const words = Buffer.from(String(reason).slice(0, 100), "utf8");
  const payload = Buffer.alloc(2 + words.length);
  payload.writeUInt16BE(code, 0);
  words.copy(payload, 2);
  return frameOf(0x8, payload);
};

/**
 * The handshake of upgrade request `request` answered on `socket` (`head`: what came after its head): the sink above, or null (not a
 * WebSocket's handshake of version 13: answered 400, closed).
 */
export function acceptSocket(request, socket, head = Buffer.alloc(0)) {
  const key = String(request.headers["sec-websocket-key"] ?? "");
  const upgrade = String(request.headers.upgrade ?? "").toLowerCase();
  const connection = String(request.headers.connection ?? "").toLowerCase().split(",").map((each) => each.trim());
  if (request.method !== "GET" || upgrade !== "websocket" || !connection.includes("upgrade") || request.headers["sec-websocket-version"] !== "13" || Buffer.from(key, "base64").length !== 16) {
    refuseUpgrade(socket, 400);
    return null;
  }
  const accept = createHash("sha1").update(key + GUID).digest("base64");
  socket.setNoDelay?.(true);
  socket.setTimeout?.(0);
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n\r\n`);
  const closers = [];
  let closed = false;
  let ending = false;
  let taken = Buffer.alloc(0);
  const gone = () => {
    if (closed) return;
    closed = true;
    for (const run of closers.splice(0)) {
      try {
        run();
      } catch {}
    }
  };
  const end = (code = 1000, reason = "") => {
    if (closed || ending) return;
    ending = true;
    try {
      socket.end(closeFrame(code, reason));
    } catch {}
    setTimeout(() => socket.destroy(), END_WAIT).unref?.();
  };
  // The page's frames, as far as they come: its close, its ping; a frame too long or not masked ends it.
  const read = (chunk) => {
    taken = taken.length ? Buffer.concat([taken, chunk]) : chunk;
    while (taken.length >= 2 && !ending) {
      const op = taken[0] & 0x0f;
      const masked = (taken[1] & 0x80) !== 0;
      let length = taken[1] & 0x7f;
      let at = 2;
      if (length === 126) {
        if (taken.length < 4) return;
        length = taken.readUInt16BE(2);
        at = 4;
      } else if (length === 127) {
        if (taken.length < 10) return;
        const long = taken.readBigUInt64BE(2);
        length = long > BigInt(FRAME_MOST) ? FRAME_MOST + 1 : Number(long);
        at = 10;
      }
      if (!masked) return end(1002, "masked");
      if (length > FRAME_MOST) return end(1009, "too large");
      if (taken.length < at + 4 + length) return;
      const mask = taken.subarray(at, at + 4);
      const payload = Buffer.from(taken.subarray(at + 4, at + 4 + length));
      for (let index = 0; index < payload.length; index++) payload[index] ^= mask[index & 3];
      taken = taken.subarray(at + 4 + length);
      if (op === 0x8) return end(payload.length >= 2 ? payload.readUInt16BE(0) : 1000);
      if (op === 0x9 && !closed) socket.write(frameOf(0xa, payload));
    }
  };
  socket.on("data", read);
  socket.on("end", () => socket.destroy());
  socket.on("error", () => socket.destroy());
  socket.on("close", gone);
  if (head?.length) read(head);
  return {
    /** Line `line` said to the page (a text frame), while it is open. */
    write(line) {
      if (closed || ending || socket.destroyed) return;
      socket.write(frameOf(0x1, Buffer.from(String(line), "utf8")));
    },
    /** Ended (its close said, `code`, `reason`), the socket closed after it. */
    end,
    get destroyed() {
      return closed || ending || socket.destroyed;
    },
    /** `run` once it is closed (either side). */
    onClose(run) {
      if (closed) run();
      else closers.push(run);
    },
  };
}
