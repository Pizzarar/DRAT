import { describe, expect, it } from "vitest";
import { simulate } from "../src/simulate.js";
import { card, plan } from "./helpers.js";

/**
 * Golden: 1 card, $1,000.00 at 24% APR (2400 bps), fixed $50 minimum, $50 budget,
 * start 2027-01. Interest = balance × 2400 / 10000 / 365 × days, half-even.
 *
 * 2027-01 (31d): 100000 × 0.24 / 365 × 31 = 2038.356… → 2038; closing 100000 + 2038 − 5000 = 97038
 * 2027-02 (28d):  97038 × 0.24 / 365 × 28 = 1786.563… → 1787; closing  97038 + 1787 − 5000 = 93825
 * 2027-03 (31d):  93825 × 0.24 / 365 × 31 = 1912.488… → 1912; closing  93825 + 1912 − 5000 = 90737
 */
const GOLDEN_PAYOFF = "2029-02";
const GOLDEN_MONTHS = 26;
const GOLDEN_TOTAL_INTEREST = 28947; // $289.47
const GOLDEN_LAST_PAYMENT = 3947;

/** Independent naive loop (plain numbers, integer tie check), not the engine's code path. */
function naive(): { months: number; payoff: string; totalInterest: number; lastPayment: number } {
  const dim = (y: number, m: number) =>
    [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!;
  let bal = 100000;
  let y = 2027;
  let m = 1;
  let total = 0;
  let count = 0;
  let last = 0;
  let payoff = "";
  while (bal > 0) {
    const num = bal * 2400 * dim(y, m);
    const den = 3_650_000;
    let q = Math.floor(num / den);
    const r = num - q * den;
    if (2 * r > den || (2 * r === den && q % 2 === 1)) q++;
    total += q;
    last = Math.min(5000, bal + q);
    bal = bal + q - last;
    count++;
    payoff = `${y}-${String(m).padStart(2, "0")}`;
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return { months: count, payoff, totalInterest: total, lastPayment: last };
}

describe("golden: $1,000 at 24%, $50/month", () => {
  const r = simulate({ startMonth: "2027-01", debts: [card("visa", 100000, 2400)] }, plan(5000, ["visa"]));

  it("first three months to the cent", () => {
    const rows = r.months.slice(0, 3).map((m) => m.debts[0]!);
    expect(rows.map((d) => d.interest.value)).toEqual([2038, 1787, 1912]);
    expect(rows.map((d) => d.closingCents)).toEqual([97038, 93825, 90737]);
    expect(rows.map((d) => d.paymentCents)).toEqual([5000, 5000, 5000]);
    expect(rows.map((d) => d.openingCents)).toEqual([100000, 97038, 93825]);
  });

  it("payoff month and total interest match the independent loop", () => {
    expect(naive()).toEqual({
      months: GOLDEN_MONTHS,
      payoff: GOLDEN_PAYOFF,
      totalInterest: GOLDEN_TOTAL_INTEREST,
      lastPayment: GOLDEN_LAST_PAYMENT,
    });
    expect(r.months).toHaveLength(GOLDEN_MONTHS);
    expect(r.payoffMonth).toBe(GOLDEN_PAYOFF);
    expect(r.perDebt[0]!.payoffMonth).toBe(GOLDEN_PAYOFF);
    expect(r.totals.totalInterest.value).toBe(GOLDEN_TOTAL_INTEREST);
    expect(r.totals.totalPaid.value).toBe(100000 + GOLDEN_TOTAL_INTEREST);
    const last = r.months.at(-1)!;
    expect(last.debts[0]!.paymentCents).toBe(GOLDEN_LAST_PAYMENT);
    expect(last.debts[0]!.closingCents).toBe(0);
    expect(last.savingsDepositCents).toBe(5000 - GOLDEN_LAST_PAYMENT);
    expect(r.capped).toBe(false);
  });

  it("totals are derived with the union of input refs and a label", () => {
    const t = r.totals.totalInterest;
    expect(t.source).toBe("derived");
    expect(t.label).toBe("Total interest");
    expect(t.from).toEqual(expect.arrayContaining([...(r.perDebt[0]!.interest.from ?? [])]));
    expect(t.from?.map((x) => x.kind).sort()).toEqual(["balance", "statement"]);
    expect(r.totals.totalPaid.from?.length).toBeGreaterThan(0);
    // projections (no actualsThroughMonth) never tag interest "assumed"
    expect(r.months.every((m) => m.debts.every((d) => d.interest.source === "derived"))).toBe(true);
  });
});
