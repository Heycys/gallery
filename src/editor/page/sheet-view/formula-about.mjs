import { t } from "../../../shared/i18n/index.mjs";

// What the functions met most often do, in a few words, for the names offered as a formula is typed (./formula.mjs): Excel's names
// themselves say it in English alone, and a function may be looked for by these words too (求和 gives SUM).
export const aboutFunctions = () => new Map([
  ["SUM", t("求和")], ["AVERAGE", t("求平均")], ["COUNT", t("数有几个数")], ["COUNTA", t("数有几格不是空的")], ["COUNTBLANK", t("数有几个空格子")],
  ["MAX", t("最大的数")], ["MIN", t("最小的数")], ["MEDIAN", t("排在中间的数")], ["LARGE", t("第几大的数")], ["SMALL", t("第几小的数")], ["RANK", t("排第几名")],
  ["IF", t("看条件给不同的结果")], ["IFS", t("几个条件依次看")], ["IFERROR", t("出错时换成别的")], ["IFNA", t("找不到时换成别的")], ["AND", t("条件都成立")], ["OR", t("有一个条件成立")], ["NOT", t("条件反过来")], ["CHOOSE", t("按号码选一个")],
  ["SUMIF", t("按条件求和")], ["SUMIFS", t("按几个条件求和")], ["COUNTIF", t("按条件计数")], ["COUNTIFS", t("按几个条件计数")], ["AVERAGEIF", t("按条件求平均")], ["AVERAGEIFS", t("按几个条件求平均")], ["MAXIFS", t("按条件找最大的")], ["MINIFS", t("按条件找最小的")],
  ["SUMPRODUCT", t("对应相乘再求和")], ["SUBTOTAL", t("只算筛选后显示的行")], ["PRODUCT", t("相乘")],
  ["VLOOKUP", t("在第一列里查找，取同一行的")], ["HLOOKUP", t("在第一行里查找，取同一列的")], ["XLOOKUP", t("在一列里查找，取另一列的")], ["LOOKUP", t("在排好序的里面查找")], ["INDEX", t("取第几行第几列的")], ["MATCH", t("查找排在第几个")], ["ROW", t("第几行")], ["COLUMN", t("第几列")],
  ["ROUND", t("四舍五入")], ["ROUNDUP", t("往上进位")], ["ROUNDDOWN", t("往下舍去")], ["INT", t("取整数")], ["MOD", t("除不尽的余数")], ["ABS", t("绝对值")], ["POWER", t("乘方")], ["SQRT", t("开平方")],
  ["TODAY", t("今天的日期")], ["NOW", t("现在的日期和时间")], ["DATE", t("用年、月、日拼成日期")], ["YEAR", t("日期里的年")], ["MONTH", t("日期里的月")], ["DAY", t("日期里的日")], ["WEEKDAY", t("星期几")], ["DAYS", t("两个日期差几天")], ["DATEDIF", t("两个日期差几年几月几天")],
  ["EDATE", t("几个月以后的日期")], ["EOMONTH", t("月底的日期")], ["NETWORKDAYS", t("两个日期之间的工作日")], ["WORKDAY", t("几个工作日以后的日期")], ["HOUR", t("时间里的小时")], ["MINUTE", t("时间里的分钟")],
  ["LEFT", t("取左边几个字")], ["RIGHT", t("取右边几个字")], ["MID", t("取中间几个字")], ["LEN", t("有几个字")], ["FIND", t("文字在第几个字，分大小写")], ["SEARCH", t("文字在第几个字")], ["SUBSTITUTE", t("把一段文字换成另一段")], ["REPLACE", t("把第几个字起的换掉")], ["TRIM", t("去掉多余的空格")],
  ["UPPER", t("换成大写")], ["LOWER", t("换成小写")], ["TEXT", t("按格式写成文字")], ["VALUE", t("把文字变成数")], ["CONCAT", t("把文字连起来")], ["TEXTJOIN", t("用符号把文字连起来")], ["EXACT", t("两段文字是不是一样")],
  ["ISBLANK", t("是不是空的")], ["ISNUMBER", t("是不是数")], ["ISTEXT", t("是不是文字")], ["ISERROR", t("是不是出错了")], ["PMT", t("贷款每期还多少")],
]);
