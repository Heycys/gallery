// Where the table's parts are put once they are loaded (parts.mjs), read by index.mjs loadParts: a table's page, which starts
// at table.mjs, has them before index.mjs runs and draws its first screen with them at once, no import to wait for; a
// JSONL's records page finds none and imports parts.mjs when its table is first drawn.
export const slot = { parts: null };
