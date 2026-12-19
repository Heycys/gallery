import path from "node:path";
import { makePlace } from "../../../src/core/documents/place.mjs";
import { createDocumentService } from "../../../src/server/document-service.mjs";

// A data file's writes as a folder's runtime makes them since 1c (src/server/folder-data.mjs `write`: a splice plan the
// DocumentService writes), for the tests that make a createDataDocs of their own on a folder store (`store`: openFolderStore's,
// or a runtime's store()): the folder mounted in a DocumentService of the store's data folder (`documents`: another one),
// its place by the FileRegistry's record, its fence the grant, the registry told after. Returns write(docId, plan, options).
export function storeWriter(store, { documents = null } = {}) {
  const service = documents ?? createDocumentService({ data: store.states.data, logger: { warn() {}, info() {} } });
  const mount = service.mount({
    id: store.folderId,
    kind: "folder",
    placeOf: (docId) => {
      const file = store.fileOf(docId);
      const record = file ? store.registry.get(docId) : null;
      return record ? makePlace({ fileId: docId, folderId: store.folderId, sourcePath: file, baseDir: path.dirname(file), resourceRoot: store.root, locationRevision: String(record.revision), relativePath: record.relativePath }) : null;
    },
    allowed: (file) => store.allowed(file) && store.isSource(file),
    tmp: store.tmp,
    platform: store.platform,
    written: (docId, evidence) => store.written(docId, evidence),
  });
  return (docId, plan, options) => mount.writePlan(docId, plan, options);
}

/**
 * A document's whole text written as the DocumentService writes it (its mount's write: the place by its file id, the fence
 * its grant, ./document-writes.mjs writeWhole), by its file's path: write(file, text, { expect }) -> true, false, or an error.
 * The store's own write refuses a document's file since 1c.
 */
export function documentWriter(store, options = {}) {
  const service = options.documents ?? createDocumentService({ data: store.states.data, logger: { warn() {}, info() {} } });
  storeWriter(store, { documents: service });
  const mount = service.mounts().find((each) => each.id === store.folderId);
  return (file, text, writeOptions = {}) => mount.write(store.idOf(file), text, { ...writeOptions, file });
}
