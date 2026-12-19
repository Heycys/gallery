import { t } from "../../shared/i18n/index.mjs";

// Why a plain page's words, a picture or a link do not change here, as the page of Gallery's that holds a plain .html says it
// (./web-page.mjs; docs/folders.md "Words changed where they stand", "An element or an area picked"): the server's codes
// (src/formats/web-html/projection.mjs and put.mjs REFUSALS, target.mjs, the folder runtime's own) put in the reader's words,
// one table for the live preview's words edited in place and 换图 (./web-inplace.mjs) and whatever writes a plain page's words after it.

/** The largest picture picked (src/shared/media.mjs UPLOAD_LIMITS.image: the server's). */
export const PICTURE_MOST = 10 * 1024 * 1024;

// What a page's refusal says (the server's codes: projection.mjs and put.mjs REFUSALS, the runtime's own).
const pageReasons = () => ({
  large: t("超过 2 MB 的网页只能看，不能在这里改字"),
  encoding: t("这个网页不是 UTF-8 编码，Gallery 不改它"),
  charset: t("这个网页声明了别的编码，Gallery 不改它"),
  interpretation: t("这个文件声明了 Gallery 格式，不是普通网页"),
  format: t("这个文件已经不是普通网页了"),
  deep: t("这个网页嵌套太深，浏览器和 Gallery 读它的方式不同，不能在这里改字"),
  costly: t("这个网页解析起来太费力，不能在这里改字"),
  unstable: t("这个网页清理掉脚本以后，浏览器会把它读成别的样子，不能在这里改字"),
  none: t("这个网页没有能在这里改的字"),
  unsure: t("还在确认这个文件的格式，稍后再试"),
  busy: t("文件一直在被修改，稍后再试"),
  missing: t("找不到这个文件"),
  offline: t("连不上 Gallery，稍后再试"),
});
// What a text's refusal says (the table's reasons of a text, and a write's).
const textReasons = () => ({
  context: t("这段字不是页面的正文（样式、noscript、文本框之类），这里不改"),
  foreign: t("图形和公式里的字暂时不能改"),
  attributes: t("外面有元素把同一个属性写了两次，这里不改"),
  select: t("这段字在一个下拉框后面，浏览器和 Gallery 读它的方式不同，这里不改"),
  parser: t("这段字是浏览器补出来或挪过来的，文件里没有原样的一段"),
  markup: t("这段字在文件里跨过了标签，这里不改"),
  page: t("这个网页的字不能在这里改"),
  entity: t("改动碰到了文件里用字符引用写的字（像 &nbsp;、&copy;），请在文件里改"),
  verify: t("这样改完，浏览器会把网页读成别的样子，没有存"),
  before: t("这段字在文件里已经变了"),
  text: t("新字里有网页存不下的字符"),
  large: t("改完会超过 2 MB，没有存"),
  ordinal: t("这段字在文件里已经变了"),
  operation: t("这次修改没有存"),
  // A paragraph's (W4: put.mjs's paragraph operation): past its bounds, or not the paragraph the card was made of.
  crowded: t("这一段里的加粗、链接太多，一次只能改其中一小段"),
  structure: t("这一段的加粗、链接在文件里已经变了，没有存"),
  notitle: t("这个网页没有标题"),
  changed: t("文件在外面改了，这段字没有存"),
  busy: t("文件一直在被修改，稍后再存"),
  offline: t("连不上 Gallery，这段字还没存"),
  // A picture's and a link's (MF-11: projection.mjs and put.mjs REFUSALS of an address), and what elementReasons says otherwise.
  srcset: t("这张图带 srcset 或放在 <picture> 里，浏览器不一定显示 src 那张，这里不换"),
  unaddressed: t("这个链接没有地址，这里不加"),
  scripted: t("这个地址是脚本，这里不改"),
  projected: t("这个元素自己写了 data-gallery-href，这里不改"),
  address: t("地址是空的、太长，或者带换行之类的字符"),
  scheme: t("这里只能用相对地址或 http、https 地址（链接还可以用 mailto、tel）"),
  outside: t("图片地址不能指到这个文件夹外面"),
});
// What the live preview's 改字 says it cannot do (W3: the server's edit target, src/formats/web-html/target.mjs), where a text's
// (above) or a page's would not say it.
const targetReasons = () => ({
  dynamic: t("这段是页面脚本写的，文件里没有，只能批注"),
  blocks: t("选中的字跨了几段，一次只能改一段"),
  mixed: t("选中的字跨了加粗、链接这类格式，一次只能改其中一段"),
  reshaped: t("页面脚本改过这一段的加粗、链接，选中的字跨了它们，一次只能改其中一段"),
  long: t("选中的字太长，一次改不了这么多"),
  body: t("这段字不能改"),
  changed: t("文件刚被改过，等页面更新后再试"),
  // Past 2 MB: what the top bar's 只读 says of it (./web-page.mjs READ_ONLY), one reason in one way (hi-drop's visual check).
  large: t("超过 2 MB 的网页只能看和批注，Gallery 不改它的字"),
  encoding: t("文件超过 2 MB 或不是 UTF-8，不能在这里改"),
  charset: t("文件超过 2 MB 或不是 UTF-8，不能在这里改"),
});
/** Why the live preview's 改字 cannot change words selected (the edit target's `reason`; `count` an ambiguous one's places). */
export function targetReason(reason, count = 2) {
  if (reason === "ambiguous") return t("这段字页面上有 {0} 处一样的，分不清是哪一处，只能批注", count);
  return targetReasons()[reason] ?? textReasons()[reason] ?? pageReasons()[reason] ?? textReasons().page;
}
/** Why the live preview's 换图 cannot change a picture picked (W5: the server's image target, target.mjs webImageTarget), or its write's refusal. */
export function pictureReason(reason, count = 2) {
  if (reason === "ambiguous") return t("页面上有 {0} 张一样的图，分不清是哪一张，只能批注", count);
  if (reason === "dynamic") return t("这张图是页面脚本放的，或者文件里找不到它，只能批注");
  // W5's review: a script changed its address (a picture loaded late), the page's picture another than the file's found, too many to check.
  if (reason === "readdressed") return t("页面脚本改过这张图的地址，要换得改脚本用的那个地址，只能批注");
  if (reason === "altered") return t("页面上的这张图和源文件里的不一样（页面脚本放的，或者改过它），只能批注");
  if (reason === "many") return t("页面上的图太多，没有在源文件里核对这一张，只能批注");
  return elementReasons()[reason] ?? textReasons()[reason] ?? pageReasons()[reason] ?? textReasons().page;
}
/** Why the live preview's 改链接 cannot change a link picked (hi-pick: the server's element target of an <a>), or its write's refusal. */
export function linkReason(reason, count = 2) {
  if (reason === "ambiguous") return t("页面上有 {0} 个一样的链接，分不清是哪一个，只能批注", count);
  if (reason === "dynamic") return t("这个链接是页面脚本放的，或者文件里找不到它，只能批注");
  if (reason === "readdressed") return t("页面脚本改过这个链接的地址，只能批注");
  if (reason === "altered") return t("页面上的这个链接和源文件里的不一样（页面脚本放的，或者改过它），只能批注");
  if (reason === "many") return t("页面上的链接太多，没有在源文件里核对这一个，只能批注");
  if (reason === "outside") return t("链接的相对地址不能指到这个文件夹外面");
  return elementReasons()[reason] ?? textReasons()[reason] ?? pageReasons()[reason] ?? textReasons().page;
}
// What 修改网页标题 says it could not write (hi-title: ./web-page.mjs retitle; the title query's reason, the title's own of
// ../../formats/web-html/projection.mjs, a write's), where a text's (below) would speak of a paragraph. In the reader's words, never
// the file's markup (hi-title's check: no <title>, no 字符引用: the user's of 2026-10-23).
const titleReasons = () => ({
  entity: t("标题里这几个特殊符号（像 ©、不换行的空格）在这里改不了，请在文件里改"),
  before: t("网页标题在文件里已经变了，等页面更新后再改"),
  changed: t("文件刚被改过，等页面更新后再改标题"),
  ordinal: t("网页标题在文件里已经变了，等页面更新后再改"),
  notitle: t("这个网页没有标题"),
  parser: t("这个网页的标题是浏览器补出来的，文件里没有原样的一段"),
  attributes: t("网页标题外面有元素把同一个属性写了两次，这里不改"),
  select: t("网页标题在一个下拉框后面，浏览器和 Gallery 读它的方式不同，这里不改"),
  foreign: t("这个标题在图形里，这里不改"),
  elsewhere: t("这个网页的标题写在文件里不常见的位置，这里不改"),
  readonly: t("这个文件在版本库自己的文件夹里（例如 .git），Gallery 只能看、不改它"),
  text: t("新标题里有网页存不下的字符"),
  large: t("超过 2 MB 的网页只能看和批注，Gallery 不改它的字"),
  busy: t("上一次改标题还没写完，稍后再试"),
  offline: t("连不上 Gallery，标题还没改"),
  operation: t("标题没有改"),
});
/** Why 修改网页标题 did not write the words (hi-title). */
export const titleReason = (reason) => titleReasons()[reason] ?? textReasons()[reason] ?? pageReasons()[reason] ?? titleReasons().operation;
/** What an edit's refusal says (a write's reason or a conflict's), the live preview's 改字 card too (W3). */
export const editReason = (reason) => textReasons()[reason] ?? pageReasons()[reason] ?? textReasons().operation;
// What a picture's or a link's refusal says where a text's words would not fit it.
const elementReasons = () => ({
  foreign: t("SVG 或公式里的图片和链接，这里不改"),
  select: t("这个元素在一个下拉框后面，浏览器和 Gallery 读它的方式不同，这里不改"),
  parser: t("这个元素是浏览器补出来的，文件里没有它自己的标签"),
  unaddressed: t("没有写地址（图片的 src 或链接的 href），这里不加"),
  attributes: t("这个元素或外面的元素把同一个属性写了两次，这里不改"),
  remade: t("文件里这个链接没有闭合，浏览器把它补成了好几个，改一个会全都变，这里不改"),
  based: t("这个网页写了 <base>，图片的相对地址不指向这个文件夹，这里不换"),
  before: t("这个地址在文件里已经变了"),
  ordinal: t("这个地址在文件里已经变了"),
  changed: t("文件在外面改了，这个地址没有存"),
  offline: t("连不上 Gallery，这个地址还没存"),
  operation: t("这次修改没有存"),
});
