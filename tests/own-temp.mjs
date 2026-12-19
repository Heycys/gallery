// Imported first by a test runner (tests/unit/run.mjs, tests/browser/run.mjs), before anything that reads os.tmpdir():
// the runner and every process it starts get a temporary folder of their own, taken away as the runner ends, and no
// compile cache (useOwnTemp in ./sweep-temp.mjs, docs/testing.md "Temporary folders").
import { useOwnTemp } from "./sweep-temp.mjs";

useOwnTemp();
