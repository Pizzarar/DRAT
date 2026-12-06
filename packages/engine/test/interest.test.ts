import { describe, expect, it } from "vitest";
import { BASIS_LABEL, cycleInterest, dailyBalanceSum, withPlannedPayment } from "../src/interest.js";
import { stated } from "../src/resolved.js";
import type { DatedTxn } from "../src/types.js";
import { ID } from "./ids.js";

const bal = (v: number) => stated(v, [{ kind: "balance", id: ID.visaBalance }], { label: "Visa balance" });
const apr = (v: number) => stated(v, [{ kind: "statement", id: ID.visaApr }], { label: "Visa APR" });
const txn = (id: string, date: string, amountCents: number): DatedTxn => ({ id, debtId: "visa", date, amountCents });

describe("cycleInterest: source tags", () => {
  it("no txns, observed cycle → derived with an assumed balance-basis input (no math on the assumed)", () => {
    const r = cycleInterest({ opening: bal(100000), apr: apr(2400), month: "2027-01", plannedPaymentCents: 5000 });
    // 100000 × 2400 × 31 / 3_650_000 = 2038.356… → 2038
    expect(r.value).toBe(2038);
    expect(r.source).toBe("derived");
    expect(r.math?.formula).toBe("balance × APR ÷ 365 × days in cycle (31 days)");
    const [basis, a, days] = r.math!.inputs;
    expect(basis).toEqual({
      value: 100000,
      source: "assumed",
      label: BASIS_LABEL,
      range: { lo: 95000, hi: 100000 },
      from: [{ kind: "balance", id: ID.visaBalance }],
    });
    expect(basis!.math).toBeUndefined();
    expect(a!.value).toBe(2400);
    expect(days).toMatchObject({ value: 31, source: "derived" });
    expect(r.from).toEqual([
      { kind: "balance", id: ID.visaBalance },
      { kind: "statement", id: ID.visaApr },
    ]);
  });
  it("observed basis range: lo = 0 without a planned payment, clamped at 0; withPlannedPayment re-bounds it purely", () => {
    const r = cycleInterest({ opening: bal(100000), apr: apr(2400), month: "2027-01" });
    expect(r.math!.inputs[0]!.range).toEqual({ lo: 0, hi: 100000 });
    const r2 = withPlannedPayment(r, 250000);
    expect(r2.math!.inputs[0]!.range).toEqual({ lo: 0, hi: 100000 });
    const r3 = withPlannedPayment(r, 1);
    expect(r3.math!.inputs[0]!.range).toEqual({ lo: 99999, hi: 100000 });
    expect(r3.value).toBe(r.value);
    expect(r.math!.inputs[0]!.range).toEqual({ lo: 0, hi: 100000 }); // r untouched
    const proj = cycleInterest({ opening: bal(100000), apr: apr(2400), month: "2027-01", basis: "projected" });
    expect(withPlannedPayment(proj, 5000)).toBe(proj);
  });
  it("observed cycle at 0% APR → plain derived (no assumption matters)", () => {
    const r = cycleInterest({ opening: bal(100000), apr: apr(0), month: "2027-01" });
    expect(r.value).toBe(0);
    expect(r.math!.inputs.some((x) => x.source === "assumed")).toBe(false);
  });
  it("no txns, projected cycle → derived with math", () => {
    const r = cycleInterest({ opening: bal(100000), apr: apr(2400), month: "2027-01", basis: "projected" });
    expect(r.value).toBe(2038);
    expect(r.source).toBe("derived");
    expect(r.math?.inputs).toHaveLength(2);
  });
  it("dated txns in the cycle → ADB, derived, txn refs in from[]", () => {
    const txns = [
      txn(ID.txn1, "2027-01-17", 31000), // counts days 17..31 = 15 days
      txn(ID.txn2, "2027-02-03", 99999), // other cycle: ignored
    ];
    const r = cycleInterest({ opening: bal(100000), apr: apr(2400), month: "2027-01", txns });
    // Σ daily = 100000×31 + 31000×15 = 3_565_000; × 2400 / 3_650_000 = 2344.11 → 2344
    expect(r.value).toBe(2344);
    expect(r.source).toBe("derived");
    expect(r.math?.formula).toMatch(/average daily balance/);
    expect(r.from).toContainEqual({ kind: "txn", id: ID.txn1 });
    expect(r.from).not.toContainEqual({ kind: "txn", id: ID.txn2 });
  });
  it("ADB: a payment early in the cycle lowers interest; credit days accrue 0", () => {
    const r = cycleInterest({
      opening: bal(100000),
      apr: apr(2400),
      month: "2027-01",
      txns: [txn(ID.txn1, "2027-01-01", -50000)],
    });
    // 50000 × 31 days → 1019.178 → 1019
    expect(r.value).toBe(1019);
    expect(dailyBalanceSum(1000, [txn(ID.txn1, "2027-01-02", -2000)], 31)).toBe(1000n);
  });
});

describe("cycleInterest: rounding and calendar", () => {
  it("exact x.5 ties round half-even", () => {
    // 1000 × 1825 × 31 / 3_650_000 = 15.5 → 16 (even)
    expect(cycleInterest({ opening: bal(1000), apr: apr(1825), month: "2027-01" }).value).toBe(16);
    // 3000 × 1825 × 31 / 3_650_000 = 46.5 → 46 (even)
    expect(cycleInterest({ opening: bal(3000), apr: apr(1825), month: "2027-01" }).value).toBe(46);
    // 5000 × 1825 × 31 / 3_650_000 = 77.5 → 78 (even)
    expect(cycleInterest({ opening: bal(5000), apr: apr(1825), month: "2027-01" }).value).toBe(78);
  });
  it("leap-year February has 29 days (daily rate stays APR/365)", () => {
    // 100000 × 2400 × 29 / 3_650_000 = 1906.849 → 1907
    expect(cycleInterest({ opening: bal(100000), apr: apr(2400), month: "2028-02" }).value).toBe(1907);
    // 100000 × 2400 × 28 / 3_650_000 = 1841.096 → 1841
    expect(cycleInterest({ opening: bal(100000), apr: apr(2400), month: "2027-02" }).value).toBe(1841);
  });
  it("zero or negative opening → 0 interest", () => {
    expect(cycleInterest({ opening: bal(0), apr: apr(2400), month: "2027-01" }).value).toBe(0);
    expect(cycleInterest({ opening: bal(-500), apr: apr(2400), month: "2027-01" }).value).toBe(0);
  });
  it("rejects non-integer inputs", () => {
    expect(() => cycleInterest({ opening: bal(100.5), apr: apr(2400), month: "2027-01" })).toThrow(RangeError);
    expect(() => cycleInterest({ opening: bal(100), apr: apr(24.5), month: "2027-01" })).toThrow(RangeError);
  });
});
