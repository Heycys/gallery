import type { Plugin } from "vite";

/** The service's routes for `npm run dev:local` and a checkout's servers; see src/server/index.mjs. */
export declare function reportPreview(): Plugin;

/** The app host's first start: the default folder, Gallery's own block packs, the default home page; see src/server/index.mjs. */
export declare function prepareHost(): Promise<{ home: { did: string } }>;
