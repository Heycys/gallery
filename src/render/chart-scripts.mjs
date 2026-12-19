import { ASSETS, publicPathOf } from "./assets.mjs";
import { lineCounter, parseReport } from "./report-tree.mjs";
import { typescript } from "./typescript.mjs";
import { attr, walk } from "../shared/html-tree.mjs";
import { CHART_SCRIPT_KINDS } from "../core/security.mjs";
import { oldGlobal } from "../shared/old-names.mjs";

// The judge of a document's own scripts (src/core/security.mjs ChartScriptJudge): on the trusted page no
// script of the document's runs (the page's policy runs Gallery's alone, by nonce); its charts are drawn in the chart
// sandbox's frames (src/render/kit/chart-frames/), each running the scripts this sends there. Each running <script> is
//   chart   it defines a chart type (DocCharts.define, or ReportCharts.define, its old name), and its top level does nothing
//           else but declare what the definitions use: function and class declarations, `const`/`let`/`var` (a
//           destructuring too) of inert values (functions, literals, objects and arrays of them, templates, operators,
//           and calls and reads whose root is d3, Math, Number, JSON, Intl… or a name the script declared), "use strict",
//           and the same inside an IIFE; a define's own arguments made of the same. Sent to the frames, no placeholder.
//   helper  no define, and only such declarations (helpers a chart script of the page uses), or nothing but comments.
//           Sent to the frames, no placeholder.
//   mixed   a define anywhere in its tree (at its top level, in an IIFE, in an `if`, in a function), and its top level
//           does something else besides (reads the page, listens, starts a timer, DocCharts.get). Sent to the frames
//           (so that its charts draw: missing a chart is worse than sending a helper too), and a placeholder says that
//           what else it does happens nowhere.
//   other   anything else: code that runs at its top level, a module, a script of another address (not the kit's), a
//           script in an <svg>, one that does not parse. Sent nowhere; a placeholder.
// Every on… attribute and javascript: address counts too (handlers, addresses). What no browser runs (JSON, a template
// type), what a <template> holds (inert), and Gallery's own tags are none of the document's code: the kit's by their
// address (an older file writes them), and every script that carries the page's own nonce mark (`own`: Gallery put it
// there, src/server/trusted-page.mjs; a document cannot know the mark, which is random for the process and never served).

// A script a browser runs as JavaScript: no type, a JavaScript MIME type (the HTML standard's list), or a module.
const SCRIPT_TYPE = /^(?:|module|(?:text|application)\/(?:x-)?(?:javascript|ecmascript)|text\/javascript1\.[0-5]|text\/(?:jscript|livescript))$/;
const KIT_PATHS = new Set(ASSETS.map(publicPathOf));
// The roots a declaration's value may call or read at the top level: what a frame has, and the language's own.
const INERT_ROOTS = new Set(["d3", "Math", "Number", "String", "Array", "Object", "JSON", "Intl", "Date", "Symbol", "Map", "Set", "WeakMap", "WeakSet", "RegExp", "Boolean", "BigInt", "parseFloat", "parseInt", "isFinite", "isNaN", "DocTokens", oldGlobal("Tokens"), "undefined", "NaN", "Infinity", "encodeURIComponent", "decodeURIComponent"]);
const DEFINERS = new Set(["DocCharts", oldGlobal("Charts")]);

/** What the code of one script is: { kind (chart, helper, mixed, other), defines, reason (why it is not chart or helper, or null) }. */
export function judgeCode(source) {
  const ts = typescript();
  const SK = ts.SyntaxKind;
  const file = ts.createSourceFile("doc.js", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (file.parseDiagnostics?.length) return { kind: "other", defines: 0, reason: "its code does not parse" };
  const lineOf = (node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const textOf = (node, most = 80) => source.slice(node.getStart(file), node.end).replace(/\s+/g, " ").slice(0, most);
  const namesIn = (name) => (ts.isIdentifier(name) ? [name.text] : ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name) ? name.elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : namesIn(element.name))) : []);
  const declared = new Set();
  let defines = 0;
  let reason = null;
  const rootOf = (node) => {
    for (;;) {
      if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression?.(node)) node = node.expression;
      else if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isCallExpression(node) || ts.isNewExpression(node)) node = node.expression;
      else break;
    }
    return ts.isIdentifier(node) ? node.text : null;
  };
  const known = (name) => declared.has(name) || INERT_ROOTS.has(name);
  // A value whose making touches nothing but what it names (a function is not run: its body is its own).
  const inert = (node) => {
    if (!node) return true;
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isClassExpression(node)) return true;
    if (ts.isLiteralExpression(node) || ts.isNoSubstitutionTemplateLiteral(node) || [SK.TrueKeyword, SK.FalseKeyword, SK.NullKeyword].includes(node.kind)) return true;
    if (ts.isRegularExpressionLiteral?.(node)) return true;
    if (ts.isTemplateExpression(node)) return node.templateSpans.every((span) => inert(span.expression));
    if (ts.isParenthesizedExpression(node)) return inert(node.expression);
    if (ts.isPrefixUnaryExpression(node)) return node.operator !== SK.PlusPlusToken && node.operator !== SK.MinusMinusToken && inert(node.operand);
    if (ts.isTypeOfExpression(node) || ts.isVoidExpression(node)) return inert(node.expression);
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      return !(operator >= SK.FirstAssignment && operator <= SK.LastAssignment) && inert(node.left) && inert(node.right);
    }
    if (ts.isConditionalExpression(node)) return inert(node.condition) && inert(node.whenTrue) && inert(node.whenFalse);
    if (ts.isArrayLiteralExpression(node)) return node.elements.every((element) => (ts.isSpreadElement(element) ? inert(element.expression) : inert(element)));
    if (ts.isObjectLiteralExpression(node)) {
      return node.properties.every((property) => {
        if (ts.isPropertyAssignment(property)) return (!ts.isComputedPropertyName(property.name) || inert(property.name.expression)) && inert(property.initializer);
        if (ts.isShorthandPropertyAssignment(property)) return known(property.name.text);
        if (ts.isSpreadAssignment(property)) return inert(property.expression);
        return ts.isMethodDeclaration(property) || ts.isGetAccessorDeclaration(property) || ts.isSetAccessorDeclaration(property);
      });
    }
    if (ts.isIdentifier(node)) return known(node.text);
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const root = rootOf(node);
      if (!root || !known(root)) return false;
      if (ts.isElementAccessExpression(node) && !inert(node.argumentExpression)) return false;
      if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && !(node.arguments ?? []).every((arg) => (ts.isSpreadElement(arg) ? inert(arg.expression) : inert(arg)))) return false;
      return ts.isIdentifier(node.expression) || inert(node.expression);
    }
    return false;
  };
  const defineCall = (node) => ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "define" && ts.isIdentifier(node.expression.expression) && DEFINERS.has(node.expression.expression.text);
  const iifeBody = (statement) => {
    if (!ts.isExpressionStatement(statement)) return null;
    let call = statement.expression;
    if (ts.isPrefixUnaryExpression(call)) call = call.operand;
    else if (ts.isVoidExpression(call)) call = call.expression;
    while (ts.isParenthesizedExpression(call)) call = call.expression;
    if (!ts.isCallExpression(call)) return null;
    let fn = call.expression;
    // (function () { … }).call(this), as a package's or an export's wrapper writes it: `this` or the global object alone.
    const global = (arg) => arg.kind === SK.ThisKeyword || (ts.isIdentifier(arg) && ["globalThis", "window", "self"].includes(arg.text));
    if (ts.isPropertyAccessExpression(fn) && fn.name.text === "call" && call.arguments.length <= 1 && call.arguments.every(global)) fn = fn.expression;
    else if (call.arguments.length > 0) return null;
    while (ts.isParenthesizedExpression(fn)) fn = fn.expression;
    if (!(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) return null;
    return ts.isBlock(fn.body) ? fn.body.statements : null;
  };
  const visit = (statements) => {
    // Declarations are hoisted: every name declared at this level is known before a value is looked at.
    for (const statement of statements) {
      if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) declared.add(statement.name.text);
      if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) namesIn(declaration.name).forEach((name) => declared.add(name));
    }
    for (const statement of statements) {
      if (ts.isExpressionStatement(statement) && defineCall(statement.expression)) {
        defines += 1;
        const [type, ...rest] = statement.expression.arguments;
        if (!type || !ts.isStringLiteralLike(type) || !rest.every(inert)) reason ??= `line ${lineOf(statement)}: a define whose arguments are made of something else (${textOf(statement)})`;
        continue;
      }
      if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEmptyStatement(statement)) continue;
      if (ts.isExpressionStatement(statement) && ts.isStringLiteral(statement.expression)) continue; // "use strict"
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (!inert(declaration.initializer)) reason ??= `line ${lineOf(statement)}: ${textOf(declaration)}`;
        }
        continue;
      }
      const body = iifeBody(statement);
      if (body) {
        visit(body);
        continue;
      }
      reason ??= `line ${lineOf(statement)}: ${textOf(statement)}`;
    }
  };
  visit(file.statements);
  // A define anywhere else (in an if, in a function the script calls): the script goes to the frames all the same, so
  // that its charts draw, and its top level does more than define (the placeholder says so).
  let anywhere = 0;
  const find = (node) => {
    if (defineCall(node)) anywhere += 1;
    ts.forEachChild(node, find);
  };
  find(file);
  if (anywhere > defines) {
    reason ??= "it defines a chart type inside other code";
    defines = anywhere;
  }
  if (defines > 0) return { kind: reason ? "mixed" : "chart", defines, reason };
  return { kind: reason ? "other" : "helper", defines: 0, reason };
}

/**
 * The document's running scripts, handlers and javascript: addresses as the page `html` holds them (judgeCode), with where
 * each is in it: { scripts: [{ line, start (its start tag's offset), tagEnd (where its start tag's ">" is), kind, reason,
 * code (its text, for one the frames get), nonceAt ({ start, end } of a nonce attribute it writes) }], handlers: [{ line, attribute, value (its code as a browser reads it) }], addresses: [{ line }], metas: [{ start,
 * end }] (each <meta http-equiv="refresh">'s http-equiv attribute) }. `own`: the nonce mark Gallery's own scripts carry
 * (none: every script but the kit's tags is the document's).
 */
export function documentScripts(html, { own = null } = {}) {
  const tree = parseReport(html);
  // Each one's line as lineAt counts it, worked out only for what is reported (most pages report nothing; asking it of every
  // element counted the page's lines once each: O(elements x lines), 2026-12-12).
  const lineAt = lineCounter(html);
  const scripts = [];
  const handlers = [];
  const addresses = [];
  const metas = [];
  const inSvg = (node) => {
    for (let at = node; at; at = at.parentNode) if (at.namespaceURI === "http://www.w3.org/2000/svg") return true;
    return false;
  };
  walk(tree, (node) => {
    const location = node.sourceCodeLocation;
    const line = () => (location ? lineAt(location.startOffset) : null);
    for (const { name, value } of node.attrs ?? []) {
      if (/^on/i.test(name)) handlers.push({ line: line(), attribute: name, value });
      else if (/^javascript:/i.test(value.replace(/[\t\n\r]/g, "").replace(/^[\x00-\x20]+/, ""))) addresses.push({ line: line(), attribute: name });
    }
    if (node.tagName === "meta" && /^\s*refresh\s*$/i.test(attr(node, "http-equiv") ?? "")) {
      const at = location?.attrs?.["http-equiv"];
      if (at) metas.push({ start: at.startOffset, end: at.endOffset });
    }
    if (node.tagName !== "script" || !location?.startTag) return;
    if (own && attr(node, "nonce") === own) return; // Gallery's own
    const nonceAt = location.startTag.attrs?.nonce ?? location.attrs?.nonce;
    const entry = { line: line(), start: location.startTag.startOffset, tagEnd: location.startTag.endOffset - 1, ...(nonceAt ? { nonceAt: { start: nonceAt.startOffset, end: nonceAt.endOffset } } : {}) };
    if (inSvg(node)) return void scripts.push({ ...entry, kind: "other", reason: "a script in an <svg>" });
    const type = (attr(node, "type") ?? "").trim().toLowerCase();
    if (!SCRIPT_TYPE.test(type)) return; // data (JSON), or a type no browser runs
    const src = attr(node, "src");
    if (src !== undefined) {
      if (KIT_PATHS.has(src.trim().replace(/[?#].*$/, ""))) return; // the kit's own tag, which an older file writes
      return void scripts.push({ ...entry, kind: "other", reason: `a script of another address (${src.slice(0, 80)})` });
    }
    if (type === "module") return void scripts.push({ ...entry, kind: "other", reason: "a module" });
    const code = node.childNodes.map((child) => child.value ?? "").join("");
    if (!code.trim()) return;
    const judged = judgeCode(code);
    scripts.push({ ...entry, kind: judged.kind, reason: judged.reason, ...(CHART_SCRIPT_KINDS[judged.kind].framed ? { code } : {}) });
  }, { inTemplates: false });
  return { scripts, handlers, addresses, metas };
}

/** The judge's answer as the contract has it (src/core/security.mjs ChartScripts) of page `html` (`own`: documentScripts'). */
export function chartScripts(html, { own = null } = {}) {
  const { scripts, handlers, addresses } = documentScripts(html, { own });
  return {
    code: scripts.filter((script) => script.code !== undefined).map((script) => script.code),
    scripts: scripts.map(({ line, kind, reason }) => ({ line, kind, reason: reason ?? "" })),
    handlers: handlers.map(({ line, attribute }) => ({ line, attribute })),
    addresses: addresses.map(({ line }) => ({ line })),
    blocked: scripts.filter((script) => CHART_SCRIPT_KINDS[script.kind].placeholder).length + handlers.length + addresses.length,
  };
}
