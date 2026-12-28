// The order a locale writes a date in: what 12/27 typed into a workbook's cell means (src/formats/xlsx/input.mjs readInput, on the server)
// goes by the reader's computer, which the page knows (src/editor/page/sheet-view/edit.mjs sends it with an edit).

/** "zh-CN" → "ymd", "en-US" → "mdy", "en-GB" → "dmy"; "ymd" for one Intl does not take. */
export function dateOrder(locale) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat(locale, { year: "numeric", month: "numeric", day: "numeric", calendar: "gregory", numberingSystem: "latn", timeZone: "UTC" }).formatToParts(new Date(Date.UTC(2006, 10, 23)));
  } catch {
    return "ymd";
  }
  const order = parts.map((part) => part.type).filter((type) => type === "year" || type === "month" || type === "day").map((type) => type[0]).join("");
  return order.startsWith("y") ? "ymd" : order.indexOf("d") < order.indexOf("m") ? "dmy" : "mdy";
}
