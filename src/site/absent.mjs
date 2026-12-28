// What a page on a website cannot do for Gallery: open a folder or a program of the visitor's computer, start a browser to print a PDF, add
// or lose a folder of its own. Written in Gallery's own words, so that the build stops where Gallery says one of them another way.
import en from "../shared/i18n/en.mjs";

const both = (words) => {
  if (typeof en[words] !== "string") throw new Error(`Gallery says "${words}" no longer (src/shared/i18n/en.mjs): src/site/absent.mjs`);
  return [words, en[words]];
};
/** Items of Gallery's menus and settings that are not shown on the site: they do nothing here, or empty the sample. */
export const HIDDEN = ["在文件夹中显示", "打开本地文件夹", "在外部编辑器中打开", "用默认程序打开", "添加文件夹…", "移除文件夹", "安装 Skill"].flatMap(both);
/** Settings of the program on a computer. */
export const HIDDEN_SETTINGS = ["startup", "skill", "connection"];
/** What Gallery's server says where it could not, and what the site says instead (./browser/words.mjs). */
export const INSTEAD = {
  absent: ["这个 Gallery 服务设成了不打开系统里的程序（测试和没有界面的环境这样设）", "打不开选择文件夹的窗口，请直接填路径"].flatMap(both),
  pdf: both("没有找到 Chrome 或 Edge：导出 PDF 需要电脑上装有其中一个浏览器"),
};
