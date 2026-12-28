// Number formats' codes as a person or an Agent types them (gallery cells --look '…=format:<code>'), for the units of what is written into a
// file (tests/unit/xlsx-patch.mjs) and of what Excel says of it (tests/unit/sheet-looks-excel.mjs).

/** Taken: Excel opens a file with each, and shows with it what Gallery shows. */
export const CODES_TAKEN = [
  "0;-0;0;@", '0;0;0;"文字"', '0;0;0;"见"@', "0;0;0;", ";;;", "0;0;0;General", "0;0;0;元", "#,##0;[Red]-#,##0", '"是";"否";"无"',
  "0.00E+00", '0"e+"', "[mm]:ss", "mm:ss", "[mm]:ss.0", "mm:ss.0", "[h]:mm:ss", "[Red]0", "YYYY-MM-DD", "yyyy年m月d日", "h时mm分ss秒",
  '0"é"', "0\\é", "0_é", "[$é-409]0", '0"％"', '0"（元）"', "0元", "¥0", "￥0", "0€", "0‰", "0–", "0…", "0📈", "0⚠️", "0かな", "0원", "▲0;▼0", "\u00a00",
];

/** Refused: Excel does not open a file with any of these. A fourth part that is not the text's, a small e, half a bracket, letters it reads as a date's. */
export const CODES_NOT_OPENED = [
  "#,##0;-#,##0;0;0", "#,##0.00;-#,##0.00;0.00;0.00", "0.0%;-0.0%;0.0%;0.0%", "0;0;0;0", ";;;0", "0;0;0;yyyy", "0;0;0;h:mm", "0e+0", "[mm:ss", "[mm:ss.0",
  "0é", "é", "0é;0é", "0ñ", "0š", "0ｅ", "Ｅ0", "0ｙ", "0ｍ", "0ｄ", "0ｈ", "0＠", "0ⓔ",
];

/** Refused: Excel opens it and shows something else than was meant, a full-width sign as the plain one it looks like. */
export const CODES_READ_OTHERWISE = ["0％", "＃0", "０．００", "0：", "0（元）", "0，0", "〇", "0　", "mm]:ss"];
