// The newer errors of a workbook (a dynamic array's #SPILL!, #CALC!): the cell says #VALUE!, what an Excel without them shows, and
// its `vm` attribute (a value's metadata, from 1) says which it really is: xl/metadata.xml's valueMetadata, the XLRICHVALUE future
// metadata it points at, the rich value that points at (xl/richData/rdrichvalue.xml) and that value's structure
// (rdrichvaluestructure.xml: an "_error", its errorType). → [[vm, text]] of the errors known here; every other rich value (a linked
// data type, a picture) is not an error and is not kept; an error of a type not in ERROR_TYPES is shown as the cell says (#VALUE!).

/** The error types Excel wrote for the errors this corpus has (tests/fixtures/xlsx/excel/formulas.xlsx): 8 #SPILL!, 13 #CALC!. */
const ERROR_TYPES = new Map([[8, "#SPILL!"], [13, "#CALC!"]]);
/**
 * The entries of metadata read at most (a workbook of linked data types has one for each cell of them): every list here is held to
 * it, for a part of hundreds of MB is a few hundred KB of zip, and a worker's heap limit does not stop one array from growing past it.
 */
const ENTRIES_MOST = 1_000_000;

const whole = (value) => {
  const number = Number(value);
  return value !== null && Number.isSafeInteger(number) && number >= 0 ? number : -1;
};

/** The newer errors of a workbook whose rich value parts are `metadata`, `richValues` and `richStructures` (names, or null). */
export async function readRichErrors(pkg, { metadata, richValues, richStructures }) {
  if (!metadata || !richValues || !richStructures) return [];
  // metadata.xml: the types by their order, each value's (type, index), XLRICHVALUE's entries' rich value
  const types = [];
  const values = []; // [type (from 1), index] of each <bk> of <valueMetadata>
  const rich = []; // the rich value of each <bk> of <futureMetadata name="XLRICHVALUE">
  const at = { future: "", values: false, inBk: false, rvb: -1 };
  await pkg.parse(metadata, {
    open(tag) {
      switch (tag.name) {
        case "metadataType":
          if (types.length < ENTRIES_MOST) types.push(tag.get("name") ?? "");
          break;
        case "futureMetadata":
          at.future = tag.get("name") ?? "";
          break;
        case "valueMetadata":
          at.values = true;
          break;
        case "bk":
          at.inBk = true;
          at.rvb = -1;
          break;
        case "rvb":
          if (at.inBk && at.future === "XLRICHVALUE") at.rvb = whole(tag.get("i"));
          break;
        case "rc":
          if (at.values && at.inBk && values.length < ENTRIES_MOST) values.push([whole(tag.get("t")), whole(tag.get("v"))]);
          break;
        default:
      }
    },
    close(name) {
      if (name === "futureMetadata") at.future = "";
      else if (name === "valueMetadata") at.values = false;
      else if (name === "bk") {
        if (at.future === "XLRICHVALUE" && rich.length < ENTRIES_MOST) rich.push(at.rvb);
        at.inBk = false;
      }
    },
  });
  if (!values.length || !rich.length) return [];
  const structures = []; // the index of errorType among an "_error" structure's keys, or -1
  let keys = -1; // how many keys of an "_error" structure went by, -1 outside one
  await pkg.parse(richStructures, {
    open(tag) {
      if (tag.name === "s") {
        keys = structures.length < ENTRIES_MOST && tag.get("t") === "_error" ? 0 : -1;
        if (structures.length < ENTRIES_MOST) structures.push(-1);
      } else if (tag.name === "k" && keys >= 0) {
        if (tag.get("n") === "errorType") structures[structures.length - 1] = keys;
        keys += 1;
      }
    },
    close(name) {
      if (name === "s") keys = -1;
    },
  });
  const errors = []; // each rich value's error (or null), in order
  let value = null;
  const handler = {
    open(tag) {
      if (tag.name === "rv") {
        const structure = whole(tag.get("s"));
        const key = errors.length < ENTRIES_MOST ? structures[structure] ?? -1 : -1;
        value = key < 0 ? null : { key, at: 0, text: null };
        if (errors.length < ENTRIES_MOST) errors.push(null);
      } else if (tag.name === "v" && value) {
        value.text = "";
        if (!tag.self) this.tokens.keepText = true;
      }
    },
    close(name) {
      if (name === "v" && value) {
        this.tokens.keepText = false;
        if (value.at === value.key) errors[errors.length - 1] = ERROR_TYPES.get(whole(value.text?.trim() || null)) ?? null;
        value.at += 1;
      } else if (name === "rv") value = null;
    },
    text(text) {
      if (value && value.text !== null && value.text.length < 64) value.text += text.slice(0, 64); // an error's type is a number
    },
  };
  await pkg.parse(richValues, handler);
  const out = [];
  values.forEach(([type, index], place) => {
    if (types[type - 1] !== "XLRICHVALUE") return;
    const error = errors[rich[index] ?? -1];
    if (error) out.push([place + 1, error]);
  });
  return out;
}
