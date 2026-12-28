import { formatById } from "../formats/registry.mjs";
import { cellsOf, detectDialect, eolOf, recordsOf } from "../formats/csv/index.mjs";
import { lineOf } from "../formats/jsonl/index.mjs";
import { titleOf, wordsOf } from "../formats/web-html/index.mjs";
import { TEXT_EDIT_LIMIT } from "../shared/text-tiers.mjs";
import { UsageError } from "./arguments.mjs";
import { versionOfRead, versionSaid } from "./locate.mjs";
import { endingSaid, fileArgument, folderLine, linesOf, numberedLines, readMarkdown, textEdits, textKind } from "./markdown-docs.mjs";

// gallery read and gallery check of the files Gallery shows that are no document of blocks
// (docs/folders.md "The commands"): a plain page (web-html: shown as it is,
// read only) and a data file (csv, jsonl: a table, a list of records, edited a cell at a time on its page). Each answers by
// what its format can (src/formats/registry.mjs capabilitiesOf): no blocks, so no --outline, --map, --block or --section; its
// lines as the file has them, numbered, the way an Agent edits it (its own file tools, by its lines). Nothing written.
// A plain text file (MF-1: text, json, yaml; by its path or its folder's address since MF-16a) is read as its text alone
// (readTextFile); gallery check checks a YAML's syntax (MF-8, D17: checkTextFiles, by ../formats/yaml/outline.mjs) and a JSON's
// (MF-16a, D17: by ../formats/json/problems.mjs), their problems by their line and column.

const LEGEND = {
  "web-html": "左栏是这个 .html 的行号。它是普通网页：Gallery 照原样显示它（只读，它的脚本在沙盒里运行），不按块编辑；要改就用文件工具改这个文件。",
  csv: "左栏是这个文件的行号。在 Gallery 里它是一张表，用户能逐格改；Agent 要改就用文件工具只改要改的行（分隔符、引号、行尾和编码照旧），改完运行 gallery check <文件>。",
  jsonl: "左栏是这个文件的行号，一行一条 JSON。用户在 Gallery 里能逐条改；Agent 要改就用文件工具只改要改的行（一行一个值，不重排），改完运行 gallery check <文件>。",
};
// What the numbered view of a text file says of its left column (A9: gallery open --line and gallery status say a place by these numbers).
const LEGEND_TEXT = "左栏是这个文件的行号：gallery open --line 和 gallery status 说的行号就是它们。只用来读：要改就用文件工具按原文改这个文件，不要拿这里的文字写回文件。";
const when = (ms) => {
  const at = new Date(ms);
  const two = (number) => String(number).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
};
const kindSaid = (format) => ({ "web-html": "普通网页", csv: "CSV 表格", jsonl: "JSONL 记录" })[format] ?? formatById(format)?.label ?? format;

// What a data file holds, as its page reads it: { rows, columns, header } for a CSV (its dialect detected as the page detects
// it), { records, bad } for a JSONL.
function factsOf(doc, md) {
  if (doc.format === "csv") {
    const dialect = detectDialect(md.slice(0, 65536), { name: doc.name, cut: md.length > 65536 });
    const records = recordsOf(md, { quote: dialect.quote, eol: eolOf(md.slice(0, 65536), dialect.quote) }).filter((record) => record.text.trim() !== "");
    const header = records.length ? cellsOf(records[0].text, dialect).cells : [];
    return { dialect, records, header, rows: Math.max(0, records.length - (dialect.header === false ? 0 : 1)), columns: header.length };
  }
  if (doc.format === "jsonl") {
    const lines = md.split("\n");
    let records = 0;
    const bad = [];
    lines.forEach((line, at) => {
      const read = lineOf(line);
      if (read.blank) return;
      if (read.value) records++;
      else bad.push({ line: at + 1, reason: read.error?.reason ?? "bad" });
    });
    return { records, bad };
  }
  return { title: titleOf(md) };
}

// gallery read of plain text file `doc` (MF-1's review): up to 20 MB (TEXT_EDIT_LIMIT, what its page edits: the size tiers of
// 2026-12-12) its text as it is (the default, --format text and --format markdown), --format json { title (its file's name, as its
// page's), format, text }; past 20 MB its size asked alone, never read, and said (exit 1). No blocks, no headings: --outline, --map, --block, --section and --format html refused (exit 1).
async function readTextFile(doc, asked) {
  const refused = (line) => {
    console.error(`问题：${line}`);
    process.exitCode = 1;
  };
  const kind = textKind(doc.format);
  // Named by its path, as gallery read takes it (MF-16a; MF-1's second review named it by its folder's address, when no command
  // took a .txt, .json or .yaml by its path).
  const whole = `gallery read ${fileArgument(doc)}`;
  const option = asked.mode !== "read" ? `--${asked.mode}` : asked.blockAsked !== null ? "--block" : asked.sectionAsked !== null ? "--section" : null;
  if (option) return refused(`${doc.name} 是${kind}，没有块和标题，不支持 ${option}：读全文用 ${whole}（--format json 带上标题和格式）。`);
  if (asked.format === "html") return refused(`${doc.name} 是${kind}，不是网页：用 ${whole} 或 --format json 读它的原文。`);
  const read = await readMarkdown(doc.file, { limit: TEXT_EDIT_LIMIT, large: TEXT_EDIT_LIMIT });
  if (!read) return refused(`读不了 ${doc.file}。`);
  if (read.skipped) return refused(`${doc.name} 有 ${(read.stat.size / 1_000_000).toFixed(1)} MB，超过 20 MB：文件太大，用你自己的文件工具读（${doc.file}）。`);
  const text = read.md.replace(/(?:\r\n|\n|\r)$/, "");
  const lines = linesOf(read.md);
  const version = versionOfRead(read);
  const range = asked.linesAsked ? { line: asked.linesAsked.line, endLine: Math.min(asked.linesAsked.endLine, lines.count) } : null;
  if (range && range.line > lines.count) return refused(`${doc.name} 只有 ${lines.count} 行，没有第 ${range.line} 行。`);
  const part = range ? Array.from({ length: range.endLine - range.line + 1 }, (_, at) => lines.text(range.line + at)).join("\n") : text;
  if (asked.format === "json") return void console.log(JSON.stringify({ title: doc.name, format: doc.format, text: part, lines: lines.count, version, ...(range ? { range } : {}) }, null, 2));
  // The numbered view (A9): a code file's default and a LaTeX source's (both edited by their lines, as gallery open --line names them),
  // any text file's lines asked (--lines 40-45); --format text and markdown are its text alone.
  if (range && asked.format !== "full") return void console.log(part);
  if (!range && !((doc.format === "code" || doc.format === "latex") && asked.format === "full")) {
    if (!doc.docId && asked.format === "full") console.error(folderLine(doc)); // that no version of it is kept, beside its text alone
    return void console.log(text);
  }
  const head = [`${doc.name}（${kind.trim()}，${lines.count} 行）`]; // (textKind leads a Latin word with a space, for 是 JSON 文件)
  head.push(`文件：${doc.file} · ${lines.count} 行 · 行尾 ${endingSaid(read.eol)}${read.bom ? " · 开头有 BOM" : ""} · 上次编辑 ${when(read.stat.mtimeMs)}${version ? ` · 版本 ${versionSaid(version)}` : ""}`);
  head.push(folderLine(doc));
  if (read.problem === "encoding") head.push("提示：这个文件不是 UTF-8，下面硬按 UTF-8 读（读不出的字是 �）。");
  if (range) head.push(`这里只有第 ${range.line === range.endLine ? range.line : `${range.line}-${range.endLine}`} 行（整篇：${whole}）`);
  head.push(LEGEND_TEXT);
  const [from, to] = range ? [range.line, range.endLine] : [1, lines.count];
  const foot = range ? `这是第 ${from}-${to} 行，共 ${lines.count} 行。` : `全部 ${lines.count} 行都在上面，没有省略。`;
  console.log([...head, "", ...numberedLines(lines, from, to, String(lines.count).length), "", foot].join("\n"));
}

/** gallery read of plain page or data file `doc` (./markdown-docs.mjs fileNamed's), `asked` as ./read.mjs readArguments reads the command line. */
export async function readPlainDocument(doc, asked, { unsaved = null } = {}) {
  if (textKind(doc.format)) return readTextFile(doc, asked);
  const kind = kindSaid(doc.format);
  if (asked.mode !== "read" || asked.blockAsked || asked.sectionAsked) throw new UsageError(`${doc.name} is a ${doc.format === "web-html" ? "plain web page" : "data file"}, with no blocks of Gallery's: read it whole (gallery read ${fileArgument(doc)}).`);
  if (asked.format === "markdown" || (asked.format === "html" && doc.format !== "web-html")) throw new UsageError(`${doc.name} is a ${doc.format === "web-html" ? "plain web page" : "data file"}: read it as it is (the default, its lines numbered), --format text${doc.format === "web-html" ? ", --format html" : ""} or --format json.`);
  const read = await readMarkdown(doc.file);
  if (!read) {
    console.error(`问题：读不了 ${doc.file}。`);
    process.exitCode = 1;
    return;
  }
  const lines = linesOf(read.md);
  const facts = factsOf(doc, read.md);
  const version = versionOfRead(read);
  const range = asked.linesAsked ? { line: asked.linesAsked.line, endLine: Math.min(asked.linesAsked.endLine, lines.count) } : null;
  if (range && range.line > lines.count) {
    console.error(`问题：${doc.name} 只有 ${lines.count} 行，没有第 ${range.line} 行。`);
    process.exitCode = 1;
    return;
  }
  if (range && (asked.format === "html" || asked.format === "text")) throw new UsageError(`--lines is read in the default view or as --format json: not with --format ${asked.format}.`);
  if (asked.format === "html") return void console.log(read.md);
  if (asked.format === "text") {
    if (unsaved) console.error(unsaved.line);
    return void console.log(doc.format === "web-html" ? wordsOf(read.md).join("\n") : read.md.replace(/(?:\r\n|\n|\r)$/, ""));
  }
  if (asked.format === "json") {
    console.log(JSON.stringify({
      document: { file: doc.file, folder: doc.root, folderId: doc.id, path: doc.relative, doc: doc.docId, format: doc.format, scope: doc.scope ?? null, lines: lines.count, eol: endingSaid(read.eol), bom: read.bom, problem: read.problem, edited: new Date(read.stat.mtimeMs).toISOString(), version, ...(doc.format === "web-html" ? { title: facts.title } : doc.format === "csv" ? { rows: facts.rows, columns: facts.columns, header: facts.header } : { records: facts.records, bad: facts.bad.map((each) => each.line) }) },
      format: "json", mode: "read", unsaved: unsaved ? { save: unsaved.save, conflicts: unsaved.conflicts } : null,
      text: range ? Array.from({ length: range.endLine - range.line + 1 }, (_, at) => lines.text(range.line + at)).join("\n") : read.md.replace(/(?:\r\n|\n|\r)$/, ""),
      ...(range ? { range } : {}),
    }, null, 2));
    return;
  }
  const what = doc.format === "web-html" ? (facts.title ? `标题「${facts.title}」` : "没有 <title>") : doc.format === "csv" ? `${facts.rows} 行 × ${facts.columns} 列` : `${facts.records} 条记录${facts.bad.length ? `，${facts.bad.length} 行读不成 JSON` : ""}`;
  const head = [`${doc.name}（${kind}，${what}）`];
  head.push(`文件：${doc.file} · ${lines.count} 行 · 行尾 ${endingSaid(read.eol)}${read.bom ? " · 开头有 BOM" : ""} · 上次编辑 ${when(read.stat.mtimeMs)}${version ? ` · 版本 ${versionSaid(version)}` : ""}`);
  head.push(folderLine(doc));
  if (read.problem === "encoding") head.push("提示：这个文件不是 UTF-8，下面硬按 UTF-8 读（读不出的字是 �）。");
  if (read.problem === "large") head.push("提示：文件超过 2 MB。");
  if (unsaved) head.push(unsaved.line);
  if (range) head.push(`这里只有第 ${range.line === range.endLine ? range.line : `${range.line}-${range.endLine}`} 行（整篇：gallery read ${fileArgument(doc)}）`);
  head.push(LEGEND[doc.format] ?? LEGEND["web-html"]);
  const [from, to] = range ? [range.line, range.endLine] : [1, lines.count];
  const foot = range ? `这是第 ${from}-${to} 行，共 ${lines.count} 行。` : `全部 ${lines.count} 行都在上面，没有省略。`;
  console.log([...head, "", ...numberedLines(lines, from, to, String(lines.count).length), "", foot].join("\n"));
}

const rank = { fail: 0, fix: 1, note: 2 };

/**
 * gallery check of plain text files `docs` (text, json, yaml; MF-1's review), by their paths or their folders' addresses (MF-16a).
 * A YAML (MF-8, D17) and a JSON (MF-16a, D17) are read up to 20 MB, UTF-8 (TEXT_EDIT_LIMIT, what their pages edit: past it, the
 * streamed tier, only the size is asked, never a byte read) and their syntax checked: a YAML's by ../formats/yaml/outline.mjs within
 * the command's own budget (YAML_CHECK_BUDGET: no clock, no outline, only what keeps its stack and its memory, MF-8's review), each
 * error a FAIL line by its line and column (stderr, exit 1 unless `allow`; the first PROBLEMS_MOST of them, the count all of them,
 * "at least" when the reading stopped at its errors' bound), each warning a note; a JSON's by the parser its page reads it with
 * (../formats/json/problems.mjs jsonSyntax: it stops at the first problem, one FAIL line by its line and column, in the page's
 * words; one nested past the tree's depth that reads all the same a note). One it did not check (larger than 20 MB, not UTF-8, a
 * YAML past the budget) is a skip line saying why and counted as not checked, never as passed, and 下一步 says so. A .txt or .log
 * has no syntax to check: a skip line says so, and it is no file "not checked" either.
 */
export async function checkTextFiles(docs, { allow = false } = {}) {
  const failed = [];
  const unchecked = []; // the YAML and JSON files whose syntax was not checked
  const kinds = new Set(); // the formats of the files that failed
  let passed = 0;
  let plain = 0; // the .txt and .log files: no syntax
  let notes = 0;
  for (const doc of docs) {
    const name = doc.root ? doc.relative : fileArgument(doc);
    if (doc.format !== "yaml" && doc.format !== "json") {
      plain++;
      // In the file language, as a plain page's skip line (MF-16c: ./check.mjs skipLine).
      const { skipLine } = await import("./check.mjs");
      console.log(skipLine(name, doc.format === "latex" ? "latex" : textEdits(doc.format) ? "text" : "text-read-only"));
      continue;
    }
    const read = await readMarkdown(doc.file, { limit: TEXT_EDIT_LIMIT, large: TEXT_EDIT_LIMIT });
    const fails = [];
    const others = [];
    let why = null; // why its syntax was not checked
    let count = null; // its errors in all ({ errors, least }), when more than are listed
    let first = false; // a JSON's: its first problem alone (the parser stops there)
    if (!read) fails.push({ line: 1, column: 1, message: "读不了这个文件" });
    else if (read.problem === "large") why = "文件超过 20 MB";
    else if (read.problem === "encoding") why = `不是 UTF-8（Gallery ${doc.format === "json" ? "不显示" : "只能看"}、不改它）`; // a JSON's page says a line alone
    else if (doc.format === "json") {
      const { jsonSyntax } = await import("../formats/json/problems.mjs");
      const problem = jsonSyntax(read.md);
      if (problem?.deep) others.push({ line: 1, column: 1, message: problem.words });
      else if (problem) {
        fails.push({ line: problem.line, column: problem.column, message: problem.words });
        first = !problem.empty;
      }
    } else {
      const { YAML_CHECK_BUDGET, yamlOutline } = await import("../formats/yaml/outline.mjs");
      const { yamlOverWords, yamlProblemWords } = await import("../formats/yaml/problems.mjs");
      const made = await yamlOutline(read.text, { budget: YAML_CHECK_BUDGET, rows: false });
      if (!made.checked) why = yamlOverWords(made.over, YAML_CHECK_BUDGET);
      for (const problem of made.problems) {
        const finding = { line: problem.line, column: problem.column, message: `${yamlProblemWords(problem.kind ?? problem.code)}（${problem.code}${problem.message ? `: ${problem.message}` : ""}）` };
        if (problem.severity === "error") fails.push(finding);
        else others.push(finding);
      }
      if (made.errors > fails.length || made.least) count = { errors: made.errors, least: made.least };
    }
    if (why) {
      unchecked.push(name);
      console.log(`skip ${name}: ${why}：Gallery 没有检查它的语法；语法要紧就用你自己的工具查`);
      continue;
    }
    if (fails.length) {
      failed.push(name);
      kinds.add(doc.format);
      // Stopped at its errors' bound (past 1,000 stray `]`, `}` or the like at the top: the composer never ran), the problems are
      // the first strays found alone: an error before them may be there unsaid (MF-8's recheck). A JSON is read up to its first.
      const all = first
        ? "a syntax error (a JSON is read up to its first error: there may be more after it, so run gallery check again once it is fixed)"
        : !count
          ? `${fails.length} syntax error${fails.length === 1 ? "" : "s"}`
          : count.least
            ? `at least ${count.errors} syntax errors; below are the first ${fails.length} stray symbols found (a ], } or the like that closes nothing), and there may be other errors before them that are not listed: fix these and run gallery check again`
            : `${count.errors} syntax errors, the first ${fails.length} below`;
      console.error(`\nFAIL ${name}: ${all}`);
      for (const finding of fails) console.error(`  - ${name}:${finding.line}:${finding.column}: ${finding.message}`);
    } else {
      passed++;
      console.log(`OK   ${name}`);
    }
    for (const finding of others) {
      notes++;
      console.log(`note ${name}:${finding.line}:${finding.column}: ${finding.message}`);
    }
  }
  const skipped = unchecked.length + plain;
  const counts = [`${passed} passed`, `${failed.length} failed`, ...(unchecked.length ? [`${unchecked.length} not checked`] : []), ...(plain ? [`${plain} with no syntax to check`] : [])];
  console.log(`Checked ${docs.length} plain text file${docs.length === 1 ? "" : "s"}: ${counts.join(", ")}${skipped ? ` (the skip line${skipped === 1 ? " says" : "s say"} why)` : ""}.`);
  // What was not checked, said in 下一步 too: a YAML's or a JSON's syntax Gallery did not look at is no pass.
  const unsaid = unchecked.length ? `; Gallery did not check the syntax of ${unchecked.join(", ")}: check ${unchecked.length === 1 ? "it" : "them"} with your own tool` : "";
  if (failed.length) {
    // What the syntax of each format that failed asks for, in a few words.
    const rules = [...kinds].map((kind) => (kind === "json" ? "the JSON's syntax: double quotes, no comma after the last item, no comments" : "the YAML's syntax: indentation in spaces, keys once a level, brackets closed"));
    console.error(`\n${failed.length} file${failed.length === 1 ? "" : "s"} failed: ${failed.join(", ")}`);
    console.error(`下一步：fix each error at its line and column (${rules.join("; ")}), then run gallery check again${unsaid}`);
    if (!allow) process.exitCode = 1;
    return;
  }
  const advice = notes ? ` (the note line${notes === 1 ? "" : "s"} above: advice, change what applies)` : "";
  if (unchecked.length) return void console.log(`下一步：nothing failed${advice}, but Gallery did not check the syntax of ${unchecked.join(", ")} (the skip line${unchecked.length === 1 ? "" : "s"} above): check ${unchecked.length === 1 ? "it" : "them"} with your own tool before you hand over`);
  console.log(`下一步：nothing failed${advice}; hand over, briefly (a small edit: a sentence or two)`);
}

/**
 * gallery check of data files `docs` (csv, jsonl; ./markdown-docs.mjs fileNamed's), as ./markdown-check.mjs checks Markdown:
 * each finding by its line, FAIL (stderr, exit 1 unless `allow`), fix and note lines, OK, the count, 下一步. A JSONL line that
 * reads as no JSON fails (its page shows it as it is and marks it bad); a CSV record with another number of cells than its
 * header is a fix (its page shows it, its cells shifted), a quote left open at the end fails (every row after it is one cell);
 * a file not UTF-8 or larger than 2 MB a note (shown, not edited, no history).
 */
export async function checkDataFiles(docs, { allow = false } = {}) {
  const failed = [];
  const out = { fix: 0, note: 0 };
  for (const doc of docs) {
    const name = doc.root ? doc.relative : fileArgument(doc);
    const read = await readMarkdown(doc.file);
    const findings = [];
    if (!read) findings.push({ level: "fail", line: 1, message: "读不了这个文件" });
    else {
      if (read.problem === "encoding") findings.push({ level: "note", line: 1, message: "不是 UTF-8：Gallery 按它认出的编码显示，但不能改它、不存它的历史版本" });
      if (read.problem === "large") findings.push({ level: "note", line: 1, message: "文件超过 2 MB：Gallery 照样显示，不存它的历史版本" });
      const facts = factsOf(doc, read.md);
      const lines = linesOf(read.md);
      if (doc.format === "jsonl") {
        for (const bad of facts.bad.slice(0, 20)) findings.push({ level: "fail", line: bad.line, message: `这一行读不成 JSON（${bad.reason}）：一行写一个完整的 JSON 值` });
        if (facts.bad.length > 20) findings.push({ level: "fail", line: facts.bad[20].line, message: `还有 ${facts.bad.length - 20} 行读不成 JSON` });
      } else if (doc.format === "csv") {
        const width = facts.columns;
        let said = 0;
        for (const record of facts.records.slice(1)) {
          const cells = cellsOf(record.text, facts.dialect).cells.length;
          if (cells === width) continue;
          if (said++ < 20) findings.push({ level: "fix", line: lines.lineOf(record.start ?? 0), message: `这一行 ${cells} 格，表头 ${width} 格：补齐或去掉多的分隔符（引号里的分隔符不算）` });
        }
        if (said > 20) findings.push({ level: "fix", line: 1, message: `还有 ${said - 20} 行的格数和表头不一样` });
        const last = facts.records.at(-1);
        if (last && facts.dialect.quote && (last.text.split(facts.dialect.quote).length - 1) % 2 === 1) findings.push({ level: "fail", line: lines.lineOf(last.start ?? 0), message: `引号 ${facts.dialect.quote} 没有关上：从这里到文件末尾都会读成一格` });
      }
    }
    if (doc.root && doc.passed) findings.push({ level: "note", line: 1, message: "侧栏不列出这个文件" });
    findings.sort((a, b) => rank[a.level] - rank[b.level] || a.line - b.line);
    const fails = findings.filter((finding) => finding.level === "fail");
    if (fails.length) {
      failed.push(name);
      console.error(`\nFAIL ${name}: ${fails.length} problem${fails.length === 1 ? "" : "s"}`);
      for (const finding of fails) console.error(`  - ${name}:${finding.line}: ${finding.message}`);
    } else console.log(`OK   ${name}`);
    for (const finding of findings.filter((each) => each.level !== "fail")) {
      out[finding.level]++;
      console.log(`${finding.level} ${name}:${finding.line}: ${finding.message}`);
    }
  }
  console.log(`Checked ${docs.length} data file${docs.length === 1 ? "" : "s"}: ${docs.length - failed.length} passed, ${failed.length} failed.`);
  if (failed.length) {
    console.error(`\n${failed.length} file${failed.length === 1 ? "" : "s"} failed: ${failed.join(", ")}`);
    if (!allow) process.exitCode = 1;
    return;
  }
  const advice = out.note ? ` (the note line${out.note === 1 ? "" : "s"} above: advice, change what applies)` : "";
  if (out.fix) console.log(`下一步：nothing failed, but first do what the ${out.fix === 1 ? "fix line above says" : `${out.fix} fix lines above say`} and run gallery check again`);
  else console.log(`下一步：nothing failed${advice}: hand over, briefly (a small edit: a sentence or two)`);
}
