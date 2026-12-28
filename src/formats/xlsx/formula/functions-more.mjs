import { expOf, less, over, plus, rootOf, times } from "./arithmetic.mjs";
import { holds, textBy } from "./text-patterns.mjs";
import { ERROR, at15, cut, finite, isError, numberIn, plainText, toNumber, toText, unknown } from "./values.mjs";

// More of the functions Gallery calculates (docs/folders.md "Excel workbooks", "Its formulas"), beside the first ones of ./functions.mjs
// and by the same rule: each is let in for the arguments Excel was asked about and answers as this does (tests/fixtures/xlsx/edit,
// more-functions), and says it does not know for the others. A range where one value is meant is among those: what a formula of before the arrays
// makes of it was not asked.

const SECONDS = 86_400;
/** The quotient up to which CEILING and its like were tried. */
const QUOTIENT_MOST = 1e12;

/** Defines them, by the means of ./functions.mjs. */
export function defineMore({ Area, define, work, raw, valueOf, areaArgument, eachOf, numbers, caught, placed, along, reach, meeting, paired, exactly, keyOf, dayIn, dateOf, LAST_DAY }) {
  // ---------- arguments ----------

  // The one value a node is; several cells there are not known, nor is IF(TRUE,), an argument left out that comes back as a value: some of
  // these call that #N/A.
  const one = (node, cx) => {
    const got = raw(node, cx);
    if (got instanceof Area && got.rows * got.cols > 1) throw unknown("array");
    if (got === null && node.k !== "none") throw unknown("arguments");
    return valueOf(got, cx);
  };
  // The values of several arguments, each made what is meant ([node, as]; one left out is undefined). An error of one is the answer.
  const given = (cx, ...wants) => {
    const out = wants.map(() => undefined);
    eachOf(wants.map((_, at) => at), (at) => {
      const [node, as] = wants[at];
      if (node !== undefined) out[at] = as(one(node, cx));
    });
    return out;
  };
  const written = (node) => (node?.k === "none" ? undefined : node); // WEEKNUM(A1,) is WEEKNUM(A1)
  const allWritten = (args) => {
    if (args.some((node) => node.k === "none")) throw unknown("arguments");
    return args;
  };
  const down = (value) => cut(toNumber(value));
  const letters = (value) => plainText(toText(value));
  // What the functions that were an add-in once make of an argument: TRUE is no number to them.
  const unlogical = (value) => {
    if (typeof value === "boolean") throw ERROR.VALUE;
    return toNumber(value);
  };
  const strictly = (value) => {
    if (typeof value === "string") throw unknown("text");
    return unlogical(value);
  };

  // ---------- several numbers ----------

  const furthest = (past) => ([from, ...rest], cx) => {
    const area = areaArgument(from, cx);
    const pairs = paired(rest);
    for (const [, asked] of pairs) caught(() => one(asked, cx));
    const at = placed(area, cx);
    const first = areaArgument(pairs[0][0], cx);
    if (first.rows !== area.rows || first.cols !== area.cols) throw ERROR.VALUE;
    let [found, stopped] = [null, null];
    meeting(pairs, cx, (row, col) => {
      const value = at(row, col);
      if (isError(value)) {
        if (stopped && stopped.error !== value.error) throw unknown("errors");
        stopped = value;
      } else if (typeof value === "number" && (found === null || past(value, found))) found = value;
    });
    if (stopped) throw stopped;
    return found ?? 0;
  };
  define("MAXIFS", 3, 255, furthest((value, most) => value > most));
  define("MINIFS", 3, 255, furthest((value, least) => value < least));

  // How far numbers lie from their mean, squared and averaged. Excel adds them and their squares up; only where little is left of that (a
  // spread small beside the numbers) it goes over them again, each less the mean. Where exactly was found by asking.
  const spread = (sample) => (args, cx) => {
    let [count, sum, squares] = [0, 0, 0];
    numbers(args, cx, (value) => {
      count += 1;
      sum = plus(sum, value);
      squares = plus(squares, times(value, value));
    });
    if (!Number.isFinite(squares) || !Number.isFinite(sum * sum)) throw ERROR.NUM;
    if (count <= sample) throw ERROR.DIV;
    if (squares === 0) {
      if (sum !== 0) throw unknown("small");
      return 0;
    }
    if (squares < 1e-280) throw unknown("small");
    const square = times(sum, sum);
    const mean = over(sum, count);
    const left = less(squares, over(square, count));
    const plain = sample ? over(left, count - 1) : over(less(times(count, squares), square), count * count);
    const [part, beside] = [left / squares / 0.01, Math.abs(plain / mean) / 0.001];
    if (Math.abs(part - 1) < 1e-9 || Math.abs(beside - 1) < 1e-9) throw unknown("digits");
    if (part > 1 && beside > 1) return finite(plain);
    let again = 0;
    numbers(args, cx, (value) => {
      const off = less(value, mean);
      again = plus(again, times(off, off));
    });
    return finite(over(again, count - sample));
  };
  for (const [name, sample] of [["VAR", 1], ["VAR.S", 1], ["VARP", 0], ["VAR.P", 0]]) define(name, 1, 255, spread(sample));
  for (const [name, of] of [["STDEV", "VAR"], ["STDEV.S", "VAR"], ["STDEVP", "VARP"], ["STDEV.P", "VARP"]]) define(name, 1, 255, (args, cx) => rootOf(work(of)(args, cx)));

  // Of an area alone. The cells SUBTOTAL passes over (./subtotal.mjs): the other subtotals, the rows hidden.
  const TOTALS = ["AVERAGE", "COUNT", "COUNTA", "MAX", "MIN", "PRODUCT", "STDEV", "STDEVP", "SUM", "VAR", "VARP"];
  define("SUBTOTAL", 2, 255, ([which, ...areas], cx) => {
    const [kind] = given(cx, [which, down]);
    const name = TOTALS[(kind > 100 ? kind - 100 : kind) - 1];
    if (!name) throw ERROR.VALUE;
    if (areas.some((node) => !["ref", "range", "table", "name"].includes(node.k))) throw unknown("array");
    for (const node of areas) areaArgument(node, cx);
    return work(name)(areas, { ...cx, scan: (area, fn) => cx.totalled(area, fn, { byHand: kind > 100, scan: cx.scan, spend: cx.spend }) });
  });

  const rank = (args, cx) => {
    const [numberNode, listNode, orderNode] = args;
    let [number, up, before, met] = [0, false, 0, false];
    eachOf([0, 1], (step) => {
      if (step === 0) {
        [number, up] = given(cx, [numberNode, toNumber], [written(orderNode), (value) => {
          if (typeof value === "string") throw ERROR.VALUE;
          return toNumber(value) !== 0;
        }]);
        return;
      }
      cx.scan(areaArgument(listNode, cx), (value) => {
        if (isError(value)) throw value;
        if (typeof value !== "number") return;
        if (value === number) met = true;
        else if (up ? value < number : value > number) before += 1;
      });
    });
    if (!met) throw ERROR.NA;
    return before + 1;
  };
  define("RANK", 2, 3, (args, cx) => rank(args, cx));
  define("RANK.EQ", 2, 3, (args, cx) => rank(args, cx));

  // ---------- money ----------

  define("NPV", 2, 255, (args, cx) => {
    let [growth, factor, sum] = [NaN, 1, 0];
    eachOf(args, (node) => {
      if (node === args[0]) {
        const [rate] = given(cx, [node, toNumber]);
        if (rate === -1) throw ERROR.DIV;
        if (rate < -1) throw unknown("rate");
        growth = plus(1, rate);
        return;
      }
      numbers([node], cx, (value) => {
        sum = plus(sum, over(value, factor));
        factor = times(factor, growth);
      });
    });
    if (factor === 0 || !Number.isFinite(factor)) throw unknown("large");
    return finite(over(sum, growth));
  });
  // The part of a debt left after `count` periods, less 1: (1 + rate) to the power -count, by e and the logarithm as Excel does.
  const grown = (rate, count) => {
    const part = over(rate, plus(2, rate));
    const square = part * part;
    let rest = 0;
    for (let n = 31; n >= 3; n -= 2) rest = square * (1 / n + rest);
    const power = times(-count, 2 * (part + part * rest)); // 2 artanh(rate / (2 + rate)) is the logarithm of 1 + rate
    if (Math.abs(power) > 700) throw unknown("large");
    const [result, left] = expOf(power);
    if (Math.abs(power) >= 1) return less(result, 1);
    return result === 1 ? power : over(times(less(result, 1), power), power - left / result);
  };
  define("PMT", 3, 5, (args, cx) => {
    const [rate, count, now, later = 0, first = 0] = given(cx, ...args.map((node) => [node, toNumber]));
    if (count === 0) throw ERROR.NUM;
    if (rate === 0) return finite(-over(plus(now, later), count));
    if (Math.abs(rate) > 0.35 || Math.abs(rate) < 1e-12) throw unknown("rate");
    const paid = plus(over(plus(now, later), grown(rate, count)), later);
    return finite(times(paid, first === 0 ? rate : over(1, plus(over(1, rate), 1))));
  });

  // ---------- to a multiple ----------

  const quotient = (number, by) => {
    const part = number / by;
    if (Math.abs(part) >= QUOTIENT_MOST) throw unknown("large");
    return at15(part);
  };
  const multiple = (how, ofNone) => (args, cx) => {
    const [number, by] = given(cx, ...allWritten(args).map((node) => [node, toNumber]));
    if (number === 0) return 0;
    if (by === 0) return ofNone();
    if (number > 0 && by < 0) throw ERROR.NUM;
    return finite(times(how(quotient(number, by)), by));
  };
  define("CEILING", 2, 2, multiple(Math.ceil, () => 0));
  define("FLOOR", 2, 2, multiple(Math.floor, () => {
    throw ERROR.DIV;
  }));
  const multipleOf = (up) => ([numberNode, byNode, wayNode], cx) => {
    const [number, by = 1, way = 0] = given(cx, [numberNode, toNumber], [written(byNode), toNumber], [wayNode, toNumber]);
    if (number === 0 || by === 0) return 0;
    const step = Math.abs(by);
    // up is away from 0 for a number below it only where it is asked for
    return finite(times((up === (number < 0 && way !== 0) ? Math.floor : Math.ceil)(quotient(number, step)), step));
  };
  define("CEILING.MATH", 1, 3, multipleOf(true));
  define("FLOOR.MATH", 1, 3, multipleOf(false));
  define("MROUND", 2, 2, (args, cx) => {
    const [number, by] = given(cx, ...allWritten(args).map((node) => [node, strictly]));
    if (number === 0 || by === 0) return 0;
    if (number < 0 !== by < 0) throw ERROR.NUM;
    const part = over(number, by);
    if (part >= QUOTIENT_MOST) throw unknown("large");
    // a half, or as little short of one as 0.7 / 0.2 is, goes up (6.05 / 0.1 is too far from it)
    const short = 0.5 - (part % 1) - 5e-15;
    if (Math.abs(short) < 5e-17) throw unknown("digits");
    return finite(times(Math.floor(part) + (short < 0 ? 1 : 0), by));
  });

  // ---------- days and times ----------

  define("TIME", 3, 3, (args, cx) => {
    const parts = given(cx, ...args.map((node) => [node, down]));
    if (parts.some((part) => part > 32_767)) throw ERROR.NUM;
    if (parts.some((part) => part < -32_768)) throw unknown("large");
    const seconds = parts[0] * 3_600 + parts[1] * 60 + parts[2];
    if (seconds < 0) throw ERROR.NUM;
    return (seconds / SECONDS) % 1;
  });
  // The second of its day a number is in, rounded: from one half of a second to the next what Excel says was told, at the half itself its
  // rounding shows. part(second) is what is wanted of it.
  const secondIn = (number, cx, part) => {
    const day = dayIn(number, cx);
    if (number > LAST_DAY + 1 - 2 / SECONDS) throw unknown("large");
    const seconds = (number - day) * SECONDS;
    const slack = 1e-6 + number * 2 ** -52 * SECONDS * 4;
    const [least, most] = [part(Math.floor(seconds + 0.5 - slack) % SECONDS), part(Math.floor(seconds + 0.5 + slack) % SECONDS)];
    if (least !== most) throw unknown("digits");
    return least;
  };
  const clock = (name, part) => define(name, 1, 1, ([node], cx) => secondIn(given(cx, [node, toNumber])[0], cx, part));
  clock("HOUR", (second) => Math.floor(second / 3_600));
  clock("MINUTE", (second) => Math.floor(second / 60) % 60);
  clock("SECOND", (second) => second % 60);

  // The week of the year that holds day `day`, weeks beginning on a Monday, the first the one with the year's first Thursday.
  const isoWeek = (day, cx) => {
    if (day < 2) return 52;
    const thursday = day - ((day + 5) % 7) + 3;
    if (thursday > LAST_DAY) throw unknown("large");
    return Math.floor((thursday - firstOf(dateOf(thursday, cx)[0], cx)) / 7) + 1;
  };
  // January 1 of a year: 1 of 1900, whose February has a day too many to Excel.
  const firstOf = (year) => (year === 1900 ? 1 : Math.round((Date.UTC(year, 0, 1) - Date.UTC(1899, 11, 30)) / 86_400_000));
  define("WEEKNUM", 1, 2, ([node, kindNode], cx) => {
    const [day, kind = 1] = given(cx, [allWritten([node])[0], (value) => dayIn(unlogical(value), cx)], [written(kindNode), (value) => cut(unlogical(value))]);
    if (kind < 0 || kind > 21) throw unknown("arguments"); // a week or #NUM!, not the same each time
    if (kind === 21) return isoWeek(day, cx);
    const begins = kind === 1 ? 0 : kind === 2 ? 1 : kind >= 11 && kind <= 17 ? (kind - 10) % 7 : -1; // 0 a Sunday
    if (begins < 0) throw ERROR.NUM;
    if (day === 0) return begins === 0 ? 0 : 1;
    const first = firstOf(dateOf(day, cx)[0]);
    const into = (((first - 1 - begins) % 7) + 7) % 7; // how far into its week January 1 is
    return Math.floor((day - first + into) / 7) + 1;
  });
  define("ISOWEEKNUM", 1, 1, ([node], cx) => isoWeek(dayIn(given(cx, [node, toNumber])[0], cx), cx));

  // The days of 0 to `day` that are no Saturday or Sunday (day 0 is a Saturday).
  const weekdaysTo = (day) => Math.floor((day + 1) / 7) * 5 + Math.max(0, ((day + 1) % 7) - 2);
  // How many of a sorted list are at most `day`.
  const upTo = (list, day) => {
    let [low, high] = [0, list.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (list[mid] <= day) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  // The arguments of both: two numbers, and the holidays → worked(from, to), the working days from one day to another, both counted. The
  // holidays are not looked at where `idle(the two numbers)`.
  const working = (args, second, cx, idle = () => false) => {
    allWritten(args.slice(0, 2));
    const free = new Set();
    let pair;
    eachOf([0, 1], (step) => {
      if (step === 0) pair = given(cx, [args[0], (value) => dayIn(strictly(value), cx)], [args[1], second]);
      else if (written(args[2]) && !(pair && idle(...pair))) {
        const add = (value) => {
          if (isError(value)) throw value;
          if (typeof value !== "number") throw unknown("holiday");
          const day = dayIn(value, cx);
          if (day % 7 > 1) free.add(day);
        };
        const got = raw(args[2], cx);
        if (got instanceof Area) cx.scan(got, add);
        else add(got);
      }
    });
    const list = [...free].sort((a, b) => a - b);
    const worked = (from, to) => weekdaysTo(to) - weekdaysTo(from - 1) - upTo(list, to) + upTo(list, from - 1);
    return [...pair, worked];
  };
  define("NETWORKDAYS", 2, 3, (args, cx) => {
    const [from, to, worked] = working(args, (value) => dayIn(strictly(value), cx), cx);
    return from <= to ? worked(from, to) : -worked(to, from) || 0;
  });
  define("WORKDAY", 2, 3, (args, cx) => {
    const [from, days, worked] = working(args, (value) => Math.floor(strictly(value)), cx, (from, days) => days === 0 || from + days < 0 || from + days > LAST_DAY);
    if (days === 0) return from;
    // the nearest day by which so many have been worked
    const enough = days > 0 ? (day) => worked(from + 1, day) >= days : (day) => worked(day, from - 1) >= -days;
    let [near, far] = [from, days > 0 ? LAST_DAY : 0];
    if (near === far || !enough(far)) throw ERROR.NUM;
    while (Math.abs(far - near) > 1) {
      const mid = Math.trunc((near + far) / 2);
      if (enough(mid)) far = mid;
      else near = mid;
    }
    return far;
  });
  define("DATEDIF", 3, 3, (args, cx) => {
    const day = (value) => dayIn(toNumber(value), cx);
    const [from, to, unit] = given(cx, [allWritten(args)[0], day], [args[1], day], [args[2], (value) => toText(value).toLowerCase()]);
    if (!["y", "m", "d", "ym", "md", "yd"].includes(unit) || from > to) throw ERROR.NUM;
    if (unit === "d") return to - from;
    if (unit === "yd") throw unknown("arguments"); // wrong in Excel itself, now by a day and now not
    const [[year, month, date], [year2, month2, date2]] = [dateOf(from, cx), dateOf(to, cx)];
    if (unit === "md") {
      if (from < 61) throw unknown("1900");
      return date2 >= date ? date2 - date : date2 - date + new Date(Date.UTC(year2, month2, 0)).getUTCDate(); // (below 0 too: Excel's)
    }
    const months = (year2 - year) * 12 + month2 - month - (date2 < date ? 1 : 0);
    return unit === "m" ? months : unit === "y" ? Math.floor(months / 12) : months % 12;
  });

  // ---------- looking up ----------

  define("XMATCH", 2, 4, ([keyNode, listNode, modeNode, orderNode], cx) => {
    const list = caught(() => raw(listNode, cx));
    if (!(list instanceof Area)) throw unknown("array");
    const [key, mode = 0, order = 1] = given(cx, [keyNode, (value) => value], [modeNode, down], [written(orderNode), down]);
    if (keyOf(key) !== key) throw unknown("blank");
    if (![-1, 0, 1, 2].includes(mode) || order === 0) throw ERROR.VALUE;
    if (list.rows > 1 && list.cols > 1) throw ERROR.VALUE;
    if (Math.abs(order) !== 1) throw unknown("arguments");
    const upright = list.rows > 1 || list.cols === 1;
    const [rows, cols] = reach([list], cx);
    const count = upright ? rows : cols;
    const cell = along(list, cx, upright, key);
    const at = order > 0 ? cell : (i) => cell(count - 1 - i);
    const found = mode === 0 || mode === 2 ? exactly(key, count, at, mode === 2) : nearestOf(key, count, at, mode);
    if (found < 0 && mode === 1) return blankIn(count, cell, upright ? list.rows : list.cols, order);
    if (found < 0) throw ERROR.NA;
    return order > 0 ? found + 1 : count - found;
  });
  // The place of the first blank cell of a list (the last by `order` -1), whose first `count` cells alone may hold something: a blank one
  // comes after every number, to Excel.
  const blankIn = (count, cell, size, order) => {
    if (order < 0 && size > count) return size;
    for (let i = 0; i < count; i += 1) {
      const place = order > 0 ? i : count - 1 - i;
      if (cell(place) === null) return place + 1;
    }
    if (size > count) return count + 1;
    throw ERROR.NA;
  };
  // The first of the numbers next to `key` on one side (`way` -1 below, 1 above), or `key` itself: the list is in no order.
  const nearestOf = (key, count, at, way) => {
    if (typeof key !== "number") throw unknown("order");
    let [found, best] = [-1, null];
    for (let i = 0; i < count; i += 1) {
      const value = at(i);
      if (value === null) continue;
      if (typeof value !== "number") throw unknown("order");
      if (value === key) return i;
      if (at15(value) === at15(key)) throw unknown("digits");
      if (value > key !== way > 0 || (best !== null && (way > 0 ? value >= best : value <= best))) continue;
      [found, best] = [i, value];
    }
    return found;
  };

  // ---------- texts ----------

  // A text sought: the pieces between its *, each a list of its characters, a ? as null; a ~ makes the character after it its own.
  const piecesOf = (sought) => {
    const pieces = [[]];
    for (let i = 0; i < sought.length; i += 1) {
      const said = sought[i];
      if (said === "*") pieces.push([]);
      else if (said === "?") pieces[pieces.length - 1].push(null);
      else if (said !== "~") pieces[pieces.length - 1].push(said);
      else if (i + 1 < sought.length) pieces[pieces.length - 1].push(sought[(i += 1)]);
    }
    return pieces;
  };
  const placeIn = (text, pieces, from, cx) => {
    let [first, at] = [-1, from];
    for (const piece of pieces) {
      cx.spend((text.length * Math.min(piece.length, 8)) >> 3);
      let start = at;
      while (start + piece.length <= text.length && !piece.every((said, i) => said === null || said === text[start + i])) start += 1;
      if (start + piece.length > text.length) return -1;
      if (first < 0) first = start;
      at = start + piece.length;
    }
    return first;
  };
  define("SEARCH", 2, 3, ([soughtNode, textNode, fromNode], cx) => {
    const [sought, text, from = 1] = given(cx, [soughtNode, letters], [textNode, letters], [fromNode, down]);
    if (from < 1 || from > text.length) throw ERROR.VALUE;
    if (sought === "") return from;
    if (sought.length > 255) throw unknown("long");
    if (/[\p{M}\p{Cf}]/u.test(sought + text)) throw unknown("characters");
    // the case of a letter counts for nothing; where that of others than A to Z makes a difference, how was not asked
    const [plain, all] = [(each) => each.replace(/[A-Z]+/g, (few) => few.toLowerCase()), (each) => each.replace(/[^\x00-\x40\u3000-\u9fff]/g, (few) => (few.toLowerCase().length === 1 ? few.toLowerCase() : few))];
    const [found, other] = [plain, all].map((same) => placeIn(same(text), piecesOf(same(sought)), from - 1, cx));
    if (found !== other) throw unknown("characters");
    if (found < 0) throw ERROR.VALUE;
    return found + 1;
  });

  define("TEXT", 2, 2, (args, cx) => {
    const [value, code] = given(cx, [allWritten(args)[0], (got) => got], [args[1], (got) => {
      if (typeof got !== "string") throw unknown("pattern");
      return got;
    }]);
    holds(code);
    if (typeof value === "boolean") return toText(value);
    const number = typeof value === "string" ? numberIn(value) : toNumber(value);
    if (number === null) {
      if (value.length > 255) throw unknown("long");
      return value;
    }
    if (Math.abs(number) > 1e290) throw unknown("large");
    const text = textBy(code, number, (hours) => {
      if (cx.date1904) throw unknown("1904");
      if (number < 0 || number >= LAST_DAY + 1) throw hours ? unknown("large") : ERROR.VALUE;
      secondIn(number, cx, (second) => second);
    });
    if (text.length > 255) throw ERROR.VALUE; // TEXT(1E300,"0")
    return text;
  });
}
