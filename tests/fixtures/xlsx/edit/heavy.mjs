// The workbooks that are heavy to edit (docs/folders.md "Editing a workbook", "How long"), made anew each time: what a person's large
// ones are like, and what no program writes and a file may still say. Each { bytes, sheet, words (what is typed into it, by address) }.
// tests/probes/xlsx-scale.mjs --mode edit times them; small ones are in tests/unit/xlsx-patch.mjs, xlsx-calculate.mjs and sheet-write.mjs.
import { MAIN, REL, STYLES, XML, book, fx, num, row, ws } from "../book.mjs";
import { zipBuffer } from "../zipwrite.mjs";

const MiB = 1024 * 1024;
const rows = (count, make) => Array.from({ length: count }, (_, at) => make(at)).join("");
const workbook = (sheets, more = {}) => zipBuffer(book({ sheets: sheets.map(([name, xml]) => ({ name, xml })), ...more }));
const paste = (column, count) => Object.fromEntries(Array.from({ length: count }, (_, at) => [`${column}${at + 1}`, String(at)]));

/**
 * A sheet of `megabytes` of XML as Excel writes a table: a number, a text, an amount, a rate, their product (one formula filled down) and
 * beside them the total of all the products. An amount is changed: its product and the total are worked out anew.
 */
function table(megabytes) {
  const lines = [];
  let [length, total] = [0, 0];
  const line = (at) => {
    const [amount, rate] = [(at * 37) % 1000, 1 + (at % 9)];
    total += amount * rate;
    const formula = at === 0 ? `<f t="shared" ref="E1:E@" si="0">C1*D1</f>` : `<f t="shared" si="0"/>`;
    return `<row r="${at + 1}" spans="1:7">${num(`A${at + 1}`, at + 1)}<c r="B${at + 1}" t="inlineStr"><is><t>item ${(at * 7919) % 100_003}</t></is></c>${num(`C${at + 1}`, amount)}${num(`D${at + 1}`, rate)}<c r="E${at + 1}">${formula}<v>${amount * rate}</v></c>${at === 0 ? "<c r=\"G1\"><f>SUM(E:E)</f><v>#</v></c>" : ""}</row>`;
  };
  while (length < megabytes * MiB - 4_096) {
    lines.push(line(lines.length));
    length += lines[lines.length - 1].length;
  }
  lines[0] = lines[0].replace("@", String(lines.length)).replace("#", String(total));
  return { bytes: workbook([["S", ws(lines.join(""))]]), words: { C5: "12.5" } };
}
/** `count` formulas, each of its own text, all of them on one rate that is changed (`all`) or on their own row's amount (one of them is). */
const formulas = (count, all) => ({ bytes: workbook([["S", ws(rows(count, (at) => row(at + 1, [num(`A${at + 1}`, at), fx(`B${at + 1}`, `ROUND(A${at + 1}*$D$1,2)`, at * 2), ...(at ? [] : [num("D1", 2)])])))]]), words: all ? { D1: "3" } : { A5: "9" } });
/** One part of the workbook with `megabytes` of spaces in it: a file of some hundred KB. */
function padded(name, megabytes) {
  const parts = book({
    sheets: [{ name: "S", xml: ws(row(1, [num("A1", 1), fx("B1", "A1*2", 2), fx("C1", "A1*3", 3)])) }],
    extraFiles: [{ name: "xl/calcChain.xml", data: `${XML}<calcChain xmlns="${MAIN}"><c r="B1" i="1"/><c r="C1" i="1"/></calcChain>` }],
    extraTypes: `<Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/>`,
    extraRels: `<Relationship Id="rId99" Type="${REL}/calcChain" Target="calcChain.xml"/>`,
  });
  const at = parts.findIndex((part) => part.name === name);
  const [, head, tail] = /^([^]*)(<\/[^<]*>\s*)$/.exec(String(parts[at].data));
  parts[at] = { ...parts[at], data: Buffer.concat([Buffer.from(head), Buffer.alloc(megabytes * MiB, 32), Buffer.from(tail)]) };
  return { bytes: zipBuffer(parts), words: { B1: "3" } };
}

export const HEAVY = {
  small: () => ({ bytes: workbook([["S", ws(row(1, [num("A1", 1), fx("B1", "A1*2", 2)]))]]), words: { A1: "3" } }),
  // ---------- what a person has ----------
  "1mb": () => table(1),
  "10mb": () => table(10),
  "50mb": () => table(50),
  "100mb": () => table(100),
  f10k: () => formulas(10_000, false),
  f100k: () => formulas(100_000, false),
  f200k: () => formulas(199_000, false),
  f10kall: (count = 10_000) => formulas(count, true),
  f100kall: () => formulas(100_000, true),
  f200kall: () => formulas(199_000, true),
  /** A running balance: each cell on the one above, the first number changed. */
  balance: (count = 500_000) => ({ bytes: workbook([["S", ws(rows(count, (at) => row(at + 1, [num(`B${at + 1}`, 1), at === 0 ? num("C1", 1) : `<c r="C${at + 1}">${at === 1 ? `<f t="shared" ref="C2:C${count}" si="0">C1+B2</f>` : `<f t="shared" si="0"/>`}<v>${at + 1}</v></c>`])))]]), words: { C1: "2" } }),
  /** `count` values looked up in a list of 2,000, one of which is changed. */
  lookups: (count = 150_000) => ({ bytes: workbook([["价格", ws(rows(2_000, (at) => row(at + 1, [num(`A${at + 1}`, at), num(`B${at + 1}`, at * 2)])))], ["清单", ws(rows(count, (at) => row(at + 1, [num(`A${at + 1}`, at % 2_000), fx(`B${at + 1}`, `VLOOKUP(A${at + 1},价格!A:B,2,FALSE)`, (at % 2_000) * 2)])))]]), sheet: "价格", words: { B2: "3" } }),
  /** Totals over a column of a million rows. */
  tall: (count = 1_000_000) => {
    const cycle = count / 1_000; // (the numbers 0 to 999, over and over)
    const totals = [["SUM(A:A)", 499_500 * cycle], ["SUMIFS(A:A,A:A,\">5\",A:A,\"<500\")", 124_735 * cycle], [`SUMPRODUCT(A1:A${count}*A1:A${count})`, 332_833_500 * cycle], ["COUNTIF(A:A,7)", cycle], ["MAX(A:A)-MIN(A:A)", 999]];
    return { bytes: workbook([["S", ws(rows(count, (at) => `<row>${num(`A${at + 1}`, at % 1_000)}${at < totals.length ? fx(`D${at + 1}`, ...totals[at]) : ""}</row>`))]]), words: { A1: "1" } };
  },
  /** A small sheet in a file of `megabytes`, all but its last ones pictures. */
  pictures: (megabytes = 45) => {
    const picture = Buffer.alloc(megabytes * MiB);
    for (let at = 0, state = 1; at + 4 <= picture.length; at += 4) picture.writeUInt32LE((state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0), at);
    return { bytes: workbook([["S", ws(rows(2_000, (at) => row(at + 1, [num(`A${at + 1}`, at), fx(`B${at + 1}`, `A${at + 1}*2`, at * 2)])))]], { extraFiles: [{ name: "xl/media/image1.png", data: picture }] }), words: { A5: "9" } };
  },
  // ---------- the most the limits let through ----------
  /** One cell read by a formula filled down a million rows. */
  down: (count = 1_000_000) => ({ bytes: workbook([["S", ws(rows(count, (at) => (at ? `<row><c r="B${at + 1}"><f t="shared" si="0"/><v>2</v></c></row>` : `<row>${num("A1", 2)}<c r="B1"><f t="shared" ref="B1:B${count}" si="0">$A$1+0</f><v>2</v></c></row>`)))]]), words: { A1: "3" } }),
  /** `areas` array formulas of two cells beside a paste of `cells`. */
  arrays: (areas = 100_000, cells = 10_000) => ({ bytes: workbook([["S", ws(rows(areas, (at) => row(at + 1, [num(`A${at + 1}`, at), `<c r="C${at + 1}"><f t="array" ref="C${at + 1}:D${at + 1}">A${at + 1}*{1,2}</f><v>${at}</v></c>`, num(`D${at + 1}`, 2 * at)])))]]), words: paste("F", cells) }),
  merges: (areas = 100_000, cells = 10_000) => ({ bytes: workbook([["S", ws(rows(areas, (at) => row(2 * at + 1, [num(`A${2 * at + 1}`, at)])), { tail: `<mergeCells count="${areas}">${rows(areas, (at) => `<mergeCell ref="A${2 * at + 1}:B${2 * at + 2}"/>`)}</mergeCells>` })]]), words: paste("F", cells) }),
  /** The same tall area merged over and over, which no program writes, beside a paste. */
  over: (areas = 100_000, cells = 10_000) => ({ bytes: workbook([["S", ws(rows(cells, (at) => row(at + 1, [num(`A${at + 1}`, at)])), { tail: `<mergeCells count="${areas}">${`<mergeCell ref="F1:G${cells}"/>`.repeat(areas)}</mergeCells>` })]]), words: paste("D", cells) }),
  /** A protected sheet, a cell of every row unlocked: a paste into those. */
  locked: (count = 90_000, cells = 10_000) => ({
    bytes: workbook([["S", ws(rows(count, (at) => `<row r="${at + 1}" s="1" customFormat="1">${num(`A${at + 1}`, at)}<c r="${at % 2 ? "C" : "D"}${at + 1}" s="11"/></row>`), { tail: `<sheetProtection sheet="1"/>` })]], { styles: STYLES.replace(`<cellXfs count="11">`, `<cellXfs count="12">`).replace("</cellXfs>", `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyProtection="1"><protection locked="0"/></xf></cellXfs>`) }),
    words: Object.fromEntries(Array.from({ length: cells }, (_, at) => [`${at % 2 ? "C" : "D"}${at + 1}`, String(at)])),
  }),
  "padded-styles": (megabytes = 300) => padded("xl/styles.xml", megabytes),
  "padded-chain": (megabytes = 300) => padded("xl/calcChain.xml", megabytes),
  "padded-workbook": (megabytes = 300) => padded("xl/workbook.xml", megabytes),
};
/** The workbook of case `name` with its sizes given (`sizes`) or its own: { bytes, sheet, words }. */
export const heavy = (name, ...sizes) => ({ sheet: "S", ...HEAVY[name](...sizes) });
