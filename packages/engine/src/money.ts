/**
 * Money primitives.
 *
 * - `Cents` is an integer number of cents (safe up to Number.MAX_SAFE_INTEGER ≈ 9e15).
 * - `Bps` is an integer number of basis points (1 bp = 0.01%, so 24% APR = 2400 bps).
 *
 * All rounding is half-even ("banker's rounding") and is done exactly on integers
 * via BigInt, so no floating-point error can push a value across a .5 boundary.
 * Rounding happens once per posting (an interest charge, a fee, a min payment).
 */

/** Integer number of cents. */
export type Cents = number;
/** Integer number of basis points (1/100 of a percent). */
export type Bps = number;

export const BPS_PER_UNIT = 10_000;
/** Day-count basis for daily periodic rates: APR / 365 (also in leap years). */
export const DAYS_PER_YEAR = 365;

export function isCents(n: unknown): n is Cents {
  return typeof n === "number" && Number.isSafeInteger(n);
}

/** Throws a RangeError unless `n` is a safe integer. Returns `n` for chaining. */
export function assertCents(n: number, what = "amount"): Cents {
  if (!Number.isSafeInteger(n)) {
    throw new RangeError(`${what} must be an integer number of cents (got ${n})`);
  }
  return n;
}

/** Throws a RangeError unless `n` is a safe integer basis-point value. */
export function assertBps(n: number, what = "rate"): Bps {
  if (!Number.isSafeInteger(n)) {
    throw new RangeError(`${what} must be an integer number of basis points (got ${n})`);
  }
  return n;
}

/** Throws a RangeError unless `n` is a non-negative safe integer basis-point value. */
export function assertNonNegativeBps(n: number, what = "rate"): Bps {
  assertBps(n, what);
  if (n < 0) throw new RangeError(`${what} must be >= 0 bps (got ${n})`);
  return n;
}

/** `a + b`, throwing a RangeError if the result leaves the safe integer range. */
export function addCents(a: Cents, b: Cents, what = "sum"): Cents {
  return assertCents(assertCents(a, what) + assertCents(b, what), what);
}

/** Throws unless `n` is a non-negative safe integer. */
export function assertNonNegativeCents(n: number, what = "amount"): Cents {
  assertCents(n, what);
  if (n < 0) throw new RangeError(`${what} must be >= 0 (got ${n})`);
  return n;
}

/**
 * Exact integer division `num / den` rounded half-even.
 * Accepts numbers (must be safe integers) or bigints. Result must fit in a safe integer.
 */
export function divHalfEven(num: number | bigint, den: number | bigint): number {
  const n = typeof num === "bigint" ? num : toBig(num, "numerator");
  let d = typeof den === "bigint" ? den : toBig(den, "denominator");
  if (d === 0n) throw new RangeError("division by zero");
  let nn = n;
  if (d < 0n) {
    d = -d;
    nn = -nn;
  }
  const neg = nn < 0n;
  const a = neg ? -nn : nn;
  let q = a / d;
  const r = a % d;
  const twice = r * 2n;
  if (twice > d || (twice === d && q % 2n === 1n)) q += 1n;
  const out = neg ? -q : q;
  const res = Number(out);
  if (!Number.isSafeInteger(res)) {
    throw new RangeError(`result ${out} exceeds the safe integer range`);
  }
  return res;
}

/**
 * Round a (possibly fractional) JS number to an integer, half-even.
 * Only exact .5 ties go to even; prefer `divHalfEven` for money math so the
 * tie is detected exactly rather than after float error.
 */
export function roundHalfEven(x: number): number {
  if (!Number.isFinite(x)) throw new RangeError(`cannot round ${x}`);
  const f = Math.floor(x);
  const diff = x - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** `cents × bps / 10000`, rounded half-even (e.g. a 3% fee, a 1% minimum). */
export function applyBps(cents: Cents, bps: Bps): Cents {
  assertCents(cents);
  assertBps(bps);
  return divHalfEven(BigInt(cents) * BigInt(bps), BigInt(BPS_PER_UNIT));
}

/** Sum of integer cents, asserting each term and every partial sum are safe integers. */
export function sumCents(values: readonly Cents[]): Cents {
  let s = 0;
  for (const v of values) s = assertCents(s + assertCents(v), "sum");
  return s;
}

function toBig(n: number, what: string): bigint {
  if (!Number.isSafeInteger(n)) throw new RangeError(`${what} must be a safe integer (got ${n})`);
  return BigInt(n);
}
