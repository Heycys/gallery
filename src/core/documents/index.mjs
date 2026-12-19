// The documents' contracts, in one place (docs/internals.md "Core contracts"):
// where a document is (./place.mjs DocumentPlace, the resolver of places), who each file is (./registry.mjs
// FileRegistry), what is kept of it (./state.mjs DocumentStateStore), and how it is opened and committed (./service.mjs
// DocumentService). Types, constants and pure functions alone. (5a-G: the old layout's adapters of them, its resolver of
// places and its format adapter, went with the workspaces; a runtime makes its own resolver.)

export { PLACE_FIELDS, PLACE_OPTIONAL, isPlace, makePlace, needPlace, needResolver, samePlace } from "./place.mjs";
export { CROSS_RECENT, EVIDENCE_FIELDS, FILE_STATES, FOLDERS_SHARDS, LOOSE_SHARD, REGISTRY_FILE, REGISTRY_VERSION, VERDICTS, evidenceOf, shardOf } from "./registry.mjs";
export { CACHE_FOLDER, CACHE_NAMES, DOCUMENTS_FOLDER, ORIGIN_FILE, STATE_KINDS, cachePath, statePaths } from "./state.mjs";
export { CONFLICT_REASONS, LOCKS_FOLDER, REFUSALS, SOURCE_FENCE_BYTES, SOURCE_HASH_LIMIT, VERSION_PARTS, createLocks, fencedSource, lockName, lockOrder, makeVersion, sourcePart, stepRefusal, versionStep } from "./service.mjs";
export { TARGET_ATTRIBUTE, chooseTarget, readReference, referenceHref, referencePath } from "./references.mjs";
