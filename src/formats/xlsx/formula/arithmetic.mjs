// The four operations as Excel does them where its last digit shows (docs/folders.md "Excel workbooks", "Its formulas"): each result is
// rounded to 64 binary places first and then to a double's 53, which is another number than rounded once where the first rounding ends
// just between two doubles, one time in about two thousand. STDEV, NPV and PMT are bit for bit Excel's with it (36,000 of them asked),
// and a hair off now and then without. Here the step is done by the machine as usual, what its rounding left out is worked out
// (Dekker's way), and the few that would have gone the other way are moved by one.

const number = new Float64Array(1);
const half = new Uint32Array(number.buffer);
const all = new BigInt64Array(number.buffer);
const SPLIT = 134_217_729;
/** From here to a half, of the last place, is a half to the first rounding. */
const NEARLY = 0.5 - 2 ** -12;

// Only a result that ends in 1 can be moved: a half goes to the even one.
const ends = (result) => {
  number[0] = result;
  return (half[0] & 1) === 1 && Number.isFinite(result);
};
function settled(result, rest) {
  number[0] = result;
  const exponent = (half[1] >>> 20) & 0x7ff;
  if (exponent < 60 || !(Math.abs(rest) >= 2 ** (exponent - 1075) * NEARLY)) return result; // (none known: a number near the largest)
  all[0] += rest > 0 === result > 0 ? 1n : -1n;
  return number[0];
}
// a * b less `product`, what it was rounded to: exact.
function restOf(a, b, product) {
  const [far, near] = [SPLIT * a, SPLIT * b];
  const a1 = far - (far - a);
  const b1 = near - (near - b);
  const [a2, b2] = [a - a1, b - b1];
  return a1 * b1 - product + a1 * b2 + a2 * b1 + a2 * b2;
}
export function times(a, b) {
  const product = a * b;
  return ends(product) ? settled(product, restOf(a, b, product)) : product;
}
export function over(a, b) {
  const part = a / b;
  if (!ends(part)) return part;
  const back = part * b;
  return settled(part, (a - back - restOf(part, b, back)) / b);
}
export function plus(a, b) {
  const sum = a + b;
  if (!ends(sum)) return sum;
  const second = sum - a;
  return settled(sum, a - (sum - second) + (b - second));
}
export const less = (a, b) => plus(a, -b);
export function rootOf(a) {
  const root = Math.sqrt(a);
  if (!ends(root)) return root;
  const back = root * root;
  return settled(root, (a - back - restOf(root, root, back)) / (2 * root));
}

// ---------- e to a power, to the last digit ----------

// Pairs of doubles: a number and what it leaves out of the exact one.
const paired = (a, b) => {
  const sum = a + b;
  return [sum, a - sum + b];
};
const multiplied = ([a, a2], [b, b2]) => {
  const product = a * b;
  return paired(product, restOf(a, b, product) + (a * b2 + a2 * b));
};
const summed = ([a, a2], [b, b2]) => {
  const sum = a + b;
  const second = sum - a;
  return paired(sum, a - (sum - second) + (b - second) + (a2 + b2));
};
const LN2 = [0.6931471805599453, 2.3190468138462996e-17];
// 1 / 1!, 1 / 2! … 1 / 8!
const PARTS = [];
for (let n = 1, product = 1; n <= 8; n += 1, product *= n) {
  const part = 1 / product;
  const back = part * product;
  PARTS.push([part, (1 - back - restOf(part, product, back)) / product]);
}
/** e to the power `y` (not past 700 either way): the double next to it, and what that leaves out. */
export function expOf(y) {
  const twos = Math.round(y / LN2[0]);
  const rest = summed([y, 0], multiplied([-twos, 0], LN2)).map((each) => each / 256);
  let sum = PARTS[7]; // e to `rest`, less 1: small, so that its digits are kept while it is squared eight times
  for (let n = 6; n >= 0; n -= 1) sum = summed(PARTS[n], multiplied(sum, rest));
  sum = multiplied(sum, rest);
  for (let n = 0; n < 8; n += 1) sum = summed([2 * sum[0], 2 * sum[1]], multiplied(sum, sum));
  return summed([1, 0], sum).map((each) => each * 2 ** twos);
}
