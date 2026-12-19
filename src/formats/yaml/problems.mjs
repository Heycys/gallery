// A YAML syntax problem in words: what `gallery check` says of a
// problem ./outline.mjs found (src/cli/plain-docs.mjs), by its kind (the `yaml` package's code, FLOW_UNCLOSED for a flow
// collection left open, ALIAS_UNDEFINED the outline's own). The YAML page says the same words in the UI's language
// (src/editor/page/text-view/yaml.mjs PROBLEM_SAID, each a t() of the same Chinese: tests/unit/yaml-surface.mjs checks they are
// the same).

export const YAML_PROBLEM_WORDS = Object.freeze({
  BAD_INDENT: "缩进不对：同一层的项要从同一列开始",
  FLOW_UNCLOSED: "方括号或花括号没有闭合：补上 ] 或 }，或者把续行缩进到比键更靠右",
  TAB_AS_INDENT: "缩进里有 Tab：YAML 只认空格缩进",
  DUPLICATE_KEY: "这个键在同一层已经有了：同一层的键不能重复",
  MISSING_CHAR: "少了字符：冒号后的空格、引号、逗号之类",
  MULTILINE_IMPLICIT_KEY: "键要写在一行里",
  BLOCK_AS_IMPLICIT_KEY: "这里不能用列表或嵌套的键值当键",
  UNEXPECTED_TOKEN: "这里有读不懂的内容",
  BAD_SCALAR_START: "值不能以这个字符开头：给它加上引号",
  BAD_DQ_ESCAPE: "双引号里的转义写错了",
  BAD_ALIAS: "锚点或别名的名字不对",
  ALIAS_UNDEFINED: "找不到这个别名的锚点：&名字 要写在 *名字 前面",
  ALIAS_PROPS: "别名前面不能有标签或锚点",
  MULTIPLE_ANCHORS: "一个值只能有一个锚点",
  MULTIPLE_TAGS: "一个值只能有一个标签",
  BAD_PROP_ORDER: "锚点和标签要写在 - 或 ? 后面",
  BLOCK_IN_FLOW: "方括号、花括号里不能有缩进写法的列表或键值",
  BAD_DIRECTIVE: "这条 % 开头的指令读不懂",
  TAG_RESOLVE_FAILED: "不认识的标签：Gallery 照原样留着它",
  BAD_COLLECTION_TYPE: "标签和它标的内容对不上",
  KEY_OVER_1024_CHARS: "键超过 1024 个字：要写成 ? 开头的键",
  NON_STRING_KEY: "键不是字符串",
  RESOURCE_EXHAUSTION: "从这里往下嵌套太深，Gallery 没有读完（多半是上面的缩进写错了）",
});
/** The words of a problem of kind `kind` (one this list does not name: the general words). */
export const yamlProblemWords = (kind) => YAML_PROBLEM_WORDS[kind] ?? "这里的 YAML 读不通";
/** A count in words (30 万, 5 万, 1000). */
const count = (n) => (n >= 10_000 && n % 10_000 === 0 ? `${n / 10_000} 万` : String(n));
/**
 * Why a YAML's syntax was not checked, or its outline not made (its `over`), as `gallery check` says it, by the budget it was
 * read within (./outline.mjs YAML_BUDGET, YAML_CHECK_BUDGET: its numbers).
 */
export function yamlOverWords(over, budget) {
  return {
    bytes: `超过 ${budget.bytes / 1_000_000} MB`,
    nodes: `超过 ${count(budget.nodes)} 个节点`,
    lexemes: "行和符号太多",
    documents: `文档超过 ${count(budget.documents)} 个`,
    // The package copies a stream's %TAG handles into each document after them: the lines, and the copies, counted.
    directives: `% 开头的指令（%TAG、%YAML）太多：指令的行数乘上其后的文档数超过 ${count(budget.directives)}`,
    depth: `嵌套超过 ${count(budget.depth)} 层`,
    nesting: `缩进写错的行太多，读出的结构嵌套超过 ${count(budget.nesting)} 层`,
    errors: `语法错误超过 ${count(budget.errors)} 处`,
    time: "读结构用时太久",
    // The server's worker (src/server/text-kinds/yaml.mjs): its heap, or a reading that failed.
    memory: "读结构用的内存太多",
    failed: "读结构时出了错",
  }[over] ?? over;
}
