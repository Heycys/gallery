// In the place of undici, which jsdom would fetch a document's files with: the exports read a document's text alone, and fetch nothing.
class Nothing {}
const none = { dispatch() { throw new Error("nothing is fetched here"); }, compose() { return none; } };
module.exports = Object.assign(Nothing, { Dispatcher: class {}, DecoratorHandler: class {}, WebSocket: class {}, getGlobalDispatcher: () => none });
