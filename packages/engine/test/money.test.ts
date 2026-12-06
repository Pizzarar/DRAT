import { describe, expect, it } from "vitest";
import { applyBps, assertCents, divHalfEven, roundHalfEven, sumCents } from "../src/money.js";

describe("half-even rounding", () => {
  it("divHalfEven: exact ties go to even, both signs", () => {
    expect(divHalfEven(5, 2)).toBe(2); // 2.5 → 2
    expect(divHalfEven(7, 2)).toBe(4); // 3.5 → 4
    expect(divHalfEven(1, 2)).toBe(0); // 0.5 → 0
    expect(divHalfEven(3, 2)).toBe(2); // 1.5 → 2
    expect(divHalfEven(-5, 2)).toBe(-2);
    expect(divHalfEven(-7, 2)).toBe(-4);
    expect(divHalfEven(5, -2)).toBe(-2);
    expect(divHalfEven(10, 4)).toBe(2); // 2.5 → 2
    expect(divHalfEven(14, 4)).toBe(4); // 3.5 → 4
  });
  it("divHalfEven: non-ties round to nearest", () => {
    expect(divHalfEven(2501, 1000)).toBe(3);
    expect(divHalfEven(2499, 1000)).toBe(2);
    expect(divHalfEven(-2501, 1000)).toBe(-3);
    // the golden month-1 interest: 100000 × 2400 × 31 / 3_650_000 = 2038.356…
    expect(divHalfEven(100000n * 2400n * 31n, 3_650_000n)).toBe(2038);
  });
  it("divHalfEven: large products are exact (BigInt), no float drift", () => {
    // 9e15 cents × 9999 bps × 31 days overflows 2^53 as a float product
    const big = 9_000_000_000_000n * 9_999n * 31n;
    expect(divHalfEven(big, 3_650_000n * 1000n)).toBe(Number((big * 2n + 3_650_000_000n) / (2n * 3_650_000_000n)));
    expect(() => divHalfEven(1, 0)).toThrow(RangeError);
  });
  it("roundHalfEven on floats", () => {
    expect(roundHalfEven(2.5)).toBe(2);
    expect(roundHalfEven(3.5)).toBe(4);
    expect(roundHalfEven(-2.5)).toBe(-2);
    expect(roundHalfEven(-3.5)).toBe(-4);
    expect(roundHalfEven(0.5)).toBe(0);
    expect(roundHalfEven(2.4999)).toBe(2);
    expect(roundHalfEven(2.5001)).toBe(3);
    expect(roundHalfEven(7)).toBe(7);
  });
  it("applyBps: 3% fee and 1% minimum with ties", () => {
    expect(applyBps(100000, 300)).toBe(3000);
    expect(applyBps(150, 100)).toBe(2); // 1.5 → 2
    expect(applyBps(250, 100)).toBe(2); // 2.5 → 2
    expect(applyBps(350, 100)).toBe(4); // 3.5 → 4
  });
});

describe("integer guards", () => {
  it("rejects non-integer cents", () => {
    expect(() => assertCents(1.5)).toThrow(RangeError);
    expect(() => assertCents(Number.NaN)).toThrow(RangeError);
    expect(() => applyBps(100, 1.5)).toThrow(RangeError);
    expect(sumCents([1, 2, 3])).toBe(6);
    expect(() => sumCents([1, 0.5])).toThrow(RangeError);
  });
});
