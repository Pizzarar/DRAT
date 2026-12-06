import { describe, expect, it } from "vitest";
import { divHalfEven } from "../src/money.js";
import { stated, userSet } from "../src/resolved.js";
import { simulate } from "../src/simulate.js";
import type { Promo } from "../src/types.js";
import { card, plan } from "./helpers.js";
import { ID } from "./ids.js";

const deferred: Promo = { kind: "deferred", startMonth: "2027-01", endMonth: "2027-06" };
const run = (budget: number, promo: Promo) =>
  simulate({ startMonth: "2027-01", debts: [card("store", 120000, 2999, { kind: "fixed", amountCents: 2500 }, promo)] }, plan(budget));

describe("deferred-interest promo", () => {
  it("balance left at endMonth → back interest posts exactly there and equals Σ shadow accruals", () => {
    const r = run(2500, deferred);
    const rows = r.months.map((m) => ({ month: m.month, d: m.debts[0]! }));
    const promoRows = rows.filter((x) => x.month <= "2027-06");
    expect(promoRows).toHaveLength(6);
    expect(promoRows.every((x) => x.d.interest.value === 0 && x.d.promo === "deferred")).toBe(true);
    const shadowSum = promoRows.reduce((a, x) => a + x.d.shadowInterest!.value, 0);
    expect(shadowSum).toBeGreaterThan(0);
    // first shadow month by hand: 120000 × 2999 × 31 / 3_650_000 = 3056.58… → 3057
    expect(promoRows[0]!.d.shadowInterest!.value).toBe(3057);

    const withBack = rows.filter((x) => x.d.backInterest !== null);
    expect(withBack.map((x) => x.month)).toEqual(["2027-06"]);
    const june = withBack[0]!.d;
    expect(june.backInterest!.value).toBe(shadowSum);
    expect(june.backInterest!.source).toBe("derived");
    expect(june.backInterest!.math!.inputs).toHaveLength(6);
    // posted after payment: closing = opening − payment + back
    expect(june.closingCents).toBe(june.openingCents - june.paymentCents + shadowSum);
    expect(r.totals.totalBackInterest.value).toBe(shadowSum);
    // standard APR from July on the balance that now includes back interest
    const july = rows.find((x) => x.month === "2027-07")!.d;
    expect(july.openingCents).toBe(june.closingCents);
    expect(july.promo).toBeNull();
    expect(july.interest.value).toBe(divHalfEven(june.closingCents * 2999 * 31, 3_650_000));
  });

  it("paid off exactly in endMonth → back interest 0", () => {
    const r = run(20000, deferred); // 6 × $200 = $1,200
    expect(r.payoffMonth).toBe("2027-06");
    const june = r.months.at(-1)!.debts[0]!;
    expect(june.closingCents).toBe(0);
    expect(june.backInterest!.value).toBe(0);
    expect(r.totals.totalBackInterest.value).toBe(0);
    expect(r.totals.totalInterest.value).toBe(0);
    expect(r.totals.totalPaid.value).toBe(120000);
  });

  it("paid off before endMonth → no back interest at all", () => {
    const r = run(40000, deferred);
    expect(r.payoffMonth).toBe("2027-03");
    expect(r.months.every((m) => m.debts.every((d) => d.backInterest === null))).toBe(true);
    expect(r.totals.totalBackInterest.value).toBe(0);
  });

  it("a deferred promo that started before the simulation adds the prior accrual (assumed $0 when unknown)", () => {
    const known: Promo = {
      kind: "deferred",
      startMonth: "2026-10",
      endMonth: "2027-02",
      shadowAccruedBefore: stated(9000, [{ kind: "statement", id: ID.promo }]),
    };
    const r = run(2500, known);
    const feb = r.months[1]!.debts[0]!;
    const shadow = r.months[0]!.debts[0]!.shadowInterest!.value + feb.shadowInterest!.value;
    expect(feb.backInterest!.value).toBe(9000 + shadow);
    const unknown = run(2500, { kind: "deferred", startMonth: "2026-10", endMonth: "2027-02" });
    const inputs = unknown.months[1]!.debts[0]!.backInterest!.math!.inputs;
    expect(inputs[0]!.source).toBe("assumed");
    expect(inputs[0]!.value).toBe(0);
  });
});

describe("true promos and fees", () => {
  it("0% promo never posts back interest; standard APR after endMonth", () => {
    const r = run(2500, { kind: "zero", startMonth: "2027-01", endMonth: "2027-06" });
    expect(r.months.every((m) => m.debts.every((d) => d.backInterest === null && d.shadowInterest === null))).toBe(true);
    expect(r.months.slice(0, 6).every((m) => m.debts[0]!.interest.value === 0)).toBe(true);
    expect(r.months[6]!.debts[0]!.interest.value).toBeGreaterThan(0);
    expect(r.totals.totalBackInterest.value).toBe(0);
  });

  it("reduced promo charges the promo APR", () => {
    const r = run(2500, {
      kind: "reduced",
      startMonth: "2027-01",
      endMonth: "2027-03",
      aprBps: stated(499, [{ kind: "statement", id: ID.promo }]),
    });
    // 120000 × 499 × 31 / 3_650_000 = 508.56… → 509
    expect(r.months[0]!.debts[0]!.interest.value).toBe(509);
    expect(r.months[0]!.debts[0]!.promo).toBe("reduced");
  });

  it("balance-transfer fee posts once, in startMonth", () => {
    const r = run(5000, {
      kind: "zero",
      startMonth: "2027-01",
      endMonth: "2027-12",
      transferFeeBps: userSet(300, [{ kind: "override", id: ID.promo }]),
    });
    const fees = r.months.flatMap((m) => m.debts.filter((d) => d.fee !== null).map((d) => [m.month, d.fee!.value]));
    expect(fees).toEqual([["2027-01", 3600]]); // 3% of $1,200
    expect(r.months[0]!.debts[0]!.closingCents).toBe(120000 + 3600 - 5000);
    expect(r.totals.totalFees.value).toBe(3600);
  });

  it("transfer fee is not posted when startMonth precedes the simulation", () => {
    const r = simulate(
      {
        startMonth: "2027-02",
        debts: [
          card("bt", 120000, 2999, { kind: "fixed", amountCents: 5000 }, {
            kind: "zero",
            startMonth: "2027-01",
            endMonth: "2027-12",
            transferFeeBps: userSet(300, []),
          }),
        ],
      },
      plan(5000),
    );
    expect(r.totals.totalFees.value).toBe(0);
  });
});
