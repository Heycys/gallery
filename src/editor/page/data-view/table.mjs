// A table's page from its first screen (a CSV's, a TSV's; the server's dataViewPage starts a JSONL's at index.mjs, its records
// loading none of the table's parts): the parts fetched beside the page's own modules, not after them, and put in
// parts-slot.mjs before index.mjs runs, which draws its first screen with them at once.
import "./parts.mjs";
import "./index.mjs";
