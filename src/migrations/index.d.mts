/**
 * A migration a process ended in the middle of its commit run on to its end, before anything reads the default folder, as
 * src/migrations/index.mjs gives it (src/vite.config.ts is the one TypeScript file that imports it; the rest of the module is
 * JavaScript read as it is, so only what that file takes is declared, as src/shared/workspace.d.mts does). Never throws: resolves
 * to what it did ([{ id, status }]).
 */
export declare function recoverAtStart(options?: { logger?: { log?: (line: string) => void; warn?: (line: string) => void } }): Promise<{ id: string; status: string }[]>;
