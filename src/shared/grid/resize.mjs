// A column's width dragged by its header's right edge (a table's core: docs/render.md "A table's controls"): written as it
// moves, one step of undo for the whole drag (`host.setColumn(id, { width }, merge)` with one merge key, `host.flush()` as it
// is let go: held meanwhile, the host tells its page), no narrower than `least` (a database's title 120px, others 64px) and,
// a frozen column, no wider than still leaves the others the room the frozen ones must (./freeze.mjs frozenMost).
import { frozenMost } from "./freeze.mjs";

/** Column `c`'s right edge pressed (`event`): its width follows the pointer until it is let go. */
export function resizeColumn(event, c, { surface, host }) {
  event.preventDefault();
  event.stopPropagation();
  const column = surface.column(c);
  const x0 = event.clientX;
  const w0 = surface.widthOf(c);
  const least = column.type === "title" ? 120 : 64;
  // A frozen column no wider than leaves the others room (so that they stay frozen while it is dragged).
  const frozen = surface.frozen();
  const most = c < frozen ? Math.max(w0, frozenMost(c, frozen, { ...surface.frozenRoom(), least })) : Infinity;
  const onMove = (moved) => {
    const width = Math.min(most, Math.max(least, Math.round(w0 + moved.clientX - x0)));
    host.setColumn(column.id, { width }, `drag:resize-${column.id}`);
  };
  const up = () => {
    removeEventListener("mousemove", onMove);
    removeEventListener("mouseup", up);
    host.flush();
  };
  addEventListener("mousemove", onMove);
  addEventListener("mouseup", up);
}
