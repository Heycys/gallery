// 表格设置 (the top bar's tool, a CSV's or a JSONL's table: docs/folders.md "表格设置"), the table core's card of pages
// (src/shared/grid/menu.mjs): 文件格式 › (a CSV's delimiter, quote, encoding and header as detected or chosen, and 自动识别
// again: what the top bar's own 文件格式 was; its right side the file's now, 逗号 · UTF-8 · 有表头), 固定列 › (none, or up to
// a column: as many as the view has room for), 显示计算行 (a switch), 单击格子先选中 (a switch: on, a press selects a cell and
// a second edits it; off, a press edits it: table.json's view.clickEdit), 属性 › (each column shown or hidden, and its kind:
// pressed, the column's kinds) and 重新识别类型 (every column's kind guessed again from the file's rows, but those the
// reader chose). What it sets is table.json's (the page's host writes it: shown in every tab), the dialect meta.json's.
// Moved out of index.mjs (formatMenu) in U6 of the table plan.
import { propMenu } from "../../../shared/grid/column-menu.mjs";
import { typeIcon } from "../../../shared/grid/icons.mjs";
import { checkItem, heading, item, note, pageHead, pop, sep } from "../../../shared/grid/menu.mjs";
import { icon } from "../../../shared/grid/icons.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { typeNameOf } from "./grid-host.mjs";
import { ICONS } from "./icons.mjs";
import { delimiterSaid, encodingSaid, quoteSaid } from "./model.mjs";
import { el } from "./tree.mjs";

const DELIMITERS = [",", "\t", ";", "|"];
const QUOTES = ['"', "'", ""];
const ENCODINGS = ["utf-8", "gb18030", "big5", "shift_jis", "utf-16le", "utf-16be", "windows-1252"];
const FREEZE_LIST = 8; // the columns 固定列 lists at most

/** A CSV's dialect in a few words: 逗号 · UTF-8 · 有表头. */
export const dialectSaid = (dialect) => (dialect ? [delimiterSaid(dialect.delimiter), encodingSaid(dialect.encoding), dialect.header ? t("有表头") : t("没有表头")].join(" · ") : "");

/**
 * The card of the page whose `ctx` gives: host (grid-host.mjs's), format, dialect() (a CSV's), setDialect(dialect or
 * null), columns() (every column, hidden ones too), shownColumns(), propOf(column), frozen() (how many columns stand
 * still), fits(count), setFrozen(count), calcShown(), setCalcShown(on), selectFirst(), setSelectFirst(on), redetect(). Returns { open(anchor, onClose),
 * isOpen() }.
 */
export function createTableSettings(ctx) {
  let api = null;

  function open(anchor, onClose) {
    if (api) return void api.close("toggle");
    let page = "main";
    const go = (next) => {
      page = next;
      api?.rebuild();
    };
    const back = (to = "main") => Object.assign(() => go(to), { label: t("返回") });
    const card = pop(ctx.host.layer, anchor, {
      align: "end",
      onClose: (reason) => {
        api = null;
        onClose?.(reason);
      },
      build: (node, handle) => {
        node.classList.add("dv-settings");
        node.dataset.page = page;
        const dialect = ctx.dialect();
        const choose = (patch) => {
          ctx.setDialect({ delimiter: dialect.delimiter, quote: dialect.quote, header: dialect.header, encoding: dialect.encoding, ...patch });
          handle.close("chosen");
        };
        if (page === "main") {
          const frozen = ctx.frozen();
          const shown = ctx.shownColumns().length;
          const all = ctx.columns().length;
          node.append(
            heading(t("表格设置")),
            ctx.format === "csv" && dialect ? item({ icon: "textLines", label: t("文件格式"), right: dialectSaid(dialect), chevron: true, onClick: () => go("format") }) : null,
            item({ icon: "pin", label: t("固定列"), right: frozen ? t("{0} 列", frozen) : t("无"), chevron: true, onClick: () => go("freeze") }),
            checkItem({ icon: "sigma", label: t("显示计算行"), on: ctx.calcShown(), look: "switch", onChange: (on) => ctx.setCalcShown(on) }),
            // (U8 of the table plan: a database's own switch, its words the same.)
            checkItem({ icon: "cursor", label: t("单击格子先选中"), on: ctx.selectFirst(), look: "switch", tip: t("勾上：点一下先选中，再点或直接打字才编辑。不勾：点一下就编辑"), onChange: (on) => ctx.setSelectFirst(on) }),
            item({ icon: "list", label: t("属性"), right: shown < all ? t("{0}/{1} 显示", shown, all) : t("{0} 列", all), chevron: true, onClick: () => go("columns") }),
            sep(),
            item({ icon: "swap", label: t("重新识别类型"), tip: t("按文件里的行重新猜每一列的类型；你自己选过的类型不变"), onClick: () => {
              ctx.redetect();
              handle.close("chosen");
            } }),
          );
          return;
        }
        if (page === "format") {
          node.append(
            pageHead(t("文件格式"), back()),
            item({ label: t("分隔符"), right: delimiterSaid(dialect.delimiter), chevron: true, onClick: () => go("delimiter") }),
            item({ label: t("引号"), right: quoteSaid(dialect.quote), chevron: true, onClick: () => go("quote") }),
            item({ label: t("编码"), right: encodingSaid(dialect.encoding), chevron: true, onClick: () => go("encoding") }),
            checkItem({ label: t("第一行是表头"), on: Boolean(dialect.header), look: "switch", onChange: (on) => choose({ header: on }) }),
            sep(),
            item({ label: dialect.detected === false ? t("恢复自动识别") : t("自动识别（现在用的）"), disabled: dialect.detected !== false, onClick: () => {
              ctx.setDialect(null);
              handle.close("chosen");
            } }),
            note(t("这些只是 Gallery 怎么读这个文件，文件本身不变。")),
          );
          return;
        }
        if (page === "delimiter" || page === "quote" || page === "encoding") {
          const list = page === "delimiter" ? DELIMITERS : page === "quote" ? QUOTES : ENCODINGS;
          const said = page === "delimiter" ? delimiterSaid : page === "quote" ? quoteSaid : encodingSaid;
          node.append(pageHead(page === "delimiter" ? t("分隔符") : page === "quote" ? t("引号") : t("编码"), back("format")),
            ...list.map((each) => item({ label: said(each), checked: dialect[page] === each, onClick: () => choose({ [page]: each }) })));
          return;
        }
        if (page === "freeze") {
          const cols = ctx.shownColumns();
          const frozen = ctx.frozen();
          node.append(pageHead(t("固定列"), back()),
            item({ label: t("不固定"), checked: frozen === 0, onClick: () => {
              ctx.setFrozen(0);
              handle.rebuild();
            } }));
          cols.slice(0, FREEZE_LIST).forEach((column, at) => {
            const fits = ctx.fits(at + 1);
            node.append(item({
              label: at === 0 ? t("第一列（{0}）", column.name) : t("到「{0}」为止（{1} 列）", column.name, at + 1),
              checked: frozen === at + 1,
              disabled: !fits,
              onClick: () => {
                ctx.setFrozen(at + 1);
                handle.rebuild();
              },
            }));
          });
          if (cols.some((_, at) => at < FREEZE_LIST && !ctx.fits(at + 1))) node.append(note(t("窗口太窄，固定不下更多列")));
          return;
        }
        if (page === "columns") {
          node.append(pageHead(t("属性"), back()));
          for (const column of ctx.columns()) {
            const prop = ctx.propOf(column);
            const line = el("div", `dv-set-col${prop.hidden ? " off" : ""}`);
            line.dataset.col = String(column.key);
            const kind = el("span", "prop-ic");
            if (prop.type !== "value") kind.append(typeIcon(prop.type, 16));
            else {
              kind.innerHTML = ICONS.value;
            }
            const name = el("span", "dv-set-name", column.name);
            const type = el("button", "dv-set-type", typeNameOf(prop.type));
            type.type = "button";
            type.disabled = prop.type === "value" || Boolean(prop.virtual);
            type.addEventListener("click", (event) => {
              event.stopPropagation();
              propMenu(ctx.host, { propId: prop.id, anchor: type, startPage: "type", inlineName: true });
            });
            const eye = el("button", "icon-btn sm");
            eye.type = "button";
            eye.dataset.eye = prop.hidden ? "off" : "on";
            eye.setAttribute("aria-label", prop.hidden ? t("显示这一列") : t("隐藏这一列"));
            eye.title = eye.getAttribute("aria-label");
            eye.append(icon(prop.hidden ? "eyeOff" : "eye", 16));
            eye.addEventListener("click", (event) => {
              event.stopPropagation();
              if (prop.hidden) ctx.host.show(prop.id);
              else ctx.host.hide(prop.id);
              handle.rebuild();
            });
            line.append(kind, name, type, eye);
            node.append(line);
          }
        }
      },
    });
    api = card;
  }

  return { open, isOpen: () => Boolean(api), close: () => api?.close("replaced") };
}
