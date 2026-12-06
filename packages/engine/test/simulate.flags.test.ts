import { describe, expect, it } from "vitest";
import { stated } from "../src/resolved.js";
import { simulate } from "../src/simulate.js";
import { card, collectDerived, plan } from "./helpers.js";
import { ID } from "./ids.js";

describe("flags and cap", () => {
  it("budget < interest → negativeAmortization every month, 600-month cap, no payoff", () => {
    // $10,000 at 24%: ~$200/month interest vs a $50 budget
    const r = simulate({ startMonth: "2027-01", debts: [card("big", 1_000_000, 2400)] }, plan(5000));
    expect(r.capped).toBe(true);
    expect(r.months).toHaveLength(600);
    expect(r.months.at(-1)!.month).toBe("2076-12");
    expect(r.payoffMonth).toBeNull();
    expect(r.perDebt[0]!.payoffMonth).toBeNull();
    expect(r.months.every((m) => m.debts[0]!.negativeAmortization)).toBe(true);
    expect(r.months[1]!.debts[0]!.openingCents).toBeGreaterThan(r.months[0]!.debts[0]!.openingCents);
  });
  it("maxMonths overrides the cap; a healthy plan is not flagged", () => {
    const r = simulate({ startMonth: "2027-01", debts: [card("visa", 100000, 2400)], maxMonths: 3 }, plan(5000));
    expect(r.capped).toBe(true);
    expect(r.months).toHaveLength(3);
    expect(r.months.some((m) => m.debts[0]!.negativeAmortization)).toBe(false);
  });
  it("budget below minimums → minimums paid anyway, shortfall reported", () => {
    const r = simulate(
      { startMonth: "2027-01", debts: [card("a", 100000, 1800), card("b", 100000, 1800)], maxMonths: 1 },
      plan(6000),
    );
    const m = r.months[0]!;
    expect(m.minimumsCents).toBe(10000);
    expect(m.paymentsCents).toBe(10000);
    expect(m.budgetShortfallCents).toBe(4000);
    expect(m.savingsDepositCents).toBe(0);
  });
});

describe("allocation", () => {
  it("extra goes in plan order and spills to the next debt in the same month", () => {
    const r = simulate(
      {
        startMonth: "2027-01",
        debts: [card("a", 100000, 0, { kind: "fixed", amountCents: 1000 }), card("b", 3000, 0, { kind: "fixed", amountCents: 1000 })],
      },
      plan(10000, ["b", "a"]),
    );
    const [a, b] = r.months[0]!.debts;
    // mins 1000 + 1000; extra 8000 → b needs 2000 more, the 6000 left spills to a
    expect(b!.paymentCents).toBe(3000);
    expect(b!.closingCents).toBe(0);
    expect(a!.paymentCents).toBe(7000);
    expect(r.perDebt.find((d) => d.debtId === "b")!.payoffMonth).toBe("2027-01");
    // month 2: b is gone, its freed minimum rolls into a (whole budget)
    expect(r.months[1]!.debts.map((d) => [d.debtId, d.paymentCents])).toEqual([["a", 10000]]);
  });
  it("leftover after every debt is paid goes to savings", () => {
    const r = simulate({ startMonth: "2027-01", debts: [card("a", 2500, 0, { kind: "fixed", amountCents: 1000 })] }, plan(10000));
    expect(r.months).toHaveLength(1);
    expect(r.months[0]!.savingsDepositCents).toBe(7500);
    expect(r.totals.totalSavingsDeposits.value).toBe(7500);
    expect(r.payoffMonth).toBe("2027-01");
  });
  it("min-payment rules: percent with floor, percent + interest, capped at owed", () => {
    const pct = simulate(
      { startMonth: "2027-01", debts: [card("p", 100000, 0, { kind: "percent", pctBps: 200, floorCents: 2500 })], maxMonths: 1 },
      plan(0),
    );
    expect(pct.months[0]!.debts[0]!.minPaymentCents).toBe(2500); // 2% of $1,000 = $20 < $25 floor
    const ppi = simulate(
      { startMonth: "2027-01", debts: [card("q", 100000, 2400, { kind: "percentPlusInterest", pctBps: 100, floorCents: 2500 })], maxMonths: 1 },
      plan(0),
    );
    // statement 100000 + 2038 = 102038; 1% = 1020.38 → 1020; + interest 2038 = 3058
    expect(ppi.months[0]!.debts[0]!.minPaymentCents).toBe(3058);
    const tiny = simulate(
      { startMonth: "2027-01", debts: [card("t", 1000, 0, { kind: "percent", pctBps: 200, floorCents: 2500 })] },
      plan(0),
    );
    expect(tiny.months[0]!.debts[0]!.minPaymentCents).toBe(1000);
    expect(tiny.months[0]!.budgetShortfallCents).toBe(1000);
  });
});

describe("source tags inside a simulation", () => {
  it("observed cycles without txns are assumed; with txns ADB-derived; projected cycles derived", () => {
    const r = simulate(
      {
        startMonth: "2027-01",
        actualsThroughMonth: "2027-02",
        debts: [card("visa", 100000, 2400)],
        txns: [{ id: ID.txn1, debtId: "visa", date: "2027-01-10", amountCents: 20000 }],
      },
      plan(5000),
    );
    const src = r.months.slice(0, 3).map((m) => m.debts[0]!.interest.source);
    expect(src).toEqual(["derived", "assumed", "derived"]);
    expect(r.months[0]!.debts[0]!.interest.from).toContainEqual({ kind: "txn", id: ID.txn1 });
    // Σ daily: 100000×31 + 20000×22 = 3_540_000 → × 2400 / 3_650_000 = 2327.67 → 2328
    expect(r.months[0]!.debts[0]!.interest.value).toBe(2328);
    expect(r.months[0]!.debts[0]!.chargesCents).toBe(20000);
    expect(r.totals.totalCharges.from).toContainEqual({ kind: "txn", id: ID.txn1 });
  });

  it("every 'derived' value in a simulate() result has math.formula and math.inputs", () => {
    const r = simulate(
      {
        startMonth: "2027-01",
        actualsThroughMonth: "2027-01",
        debts: [
          card("visa", 250000, 2499, { kind: "percentPlusInterest", pctBps: 100, floorCents: 2500 }),
          card("store", 80000, 2999, { kind: "fixed", amountCents: 3000 }, {
            kind: "deferred",
            startMonth: "2027-01",
            endMonth: "2027-04",
            transferFeeBps: stated(300, [{ kind: "statement", id: ID.promo }]),
          }),
        ],
        txns: [{ id: ID.txn2, debtId: "visa", date: "2027-01-05", amountCents: -10000 }],
      },
      plan(12000, ["store"]),
    );
    const all = collectDerived(r);
    expect(all.length).toBeGreaterThan(50);
    for (const d of all) {
      expect(typeof d.math?.formula).toBe("string");
      expect((d.math!.formula as string).trim().length).toBeGreaterThan(0);
      expect(Array.isArray(d.math!.inputs)).toBe(true);
    }
    expect(r.payoffMonth).not.toBeNull();
  });

  it("all-zero input simulates nothing", () => {
    const r = simulate({ startMonth: "2027-01", debts: [card("z", 0, 2400)] }, plan(5000));
    expect(r.months).toHaveLength(0);
    expect(r.payoffMonth).toBeNull();
    expect(r.capped).toBe(false);
    expect(r.totals.totalPaid.value).toBe(0);
  });

  it("rejects bad input", () => {
    expect(() => simulate({ startMonth: "2027-1", debts: [] }, plan(0))).toThrow(RangeError);
    expect(() => simulate({ startMonth: "2027-01", debts: [card("a", 100.5, 0)] }, plan(0))).toThrow(RangeError);
    expect(() => simulate({ startMonth: "2027-01", debts: [card("a", 100, 0)] }, plan(0, ["nope"]))).toThrow(RangeError);
    expect(() => simulate({ startMonth: "2027-01", debts: [card("a", 100, 0), card("a", 1, 0)] }, plan(0))).toThrow(RangeError);
  });
});
