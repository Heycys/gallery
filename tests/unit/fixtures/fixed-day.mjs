// "Today" held still for a test: what `run` does with `new Date()` or `Date.now()` is a day at noon of the reader's clock
// (`day`, 2026-12-05), whatever the machine's date is. `run` is synchronous (the real Date is back as it returns).
export function atDay(day, run) {
  const Real = globalThis.Date;
  const [year, month, date] = day.split("-").map(Number);
  const fixed = new Real(year, month - 1, date, 12).getTime();
  class Fixed extends Real {
    constructor(...args) {
      if (args.length === 0) super(fixed);
      else super(...args);
    }
    static now() {
      return fixed;
    }
  }
  globalThis.Date = Fixed;
  try {
    return run();
  } finally {
    globalThis.Date = Real;
  }
}
