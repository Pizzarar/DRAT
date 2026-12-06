// E1–E3 review follow-ups (rn-842fe867e2c1).
import { describe, expect, it } from "vitest";
import { cycleInterest } from "../src/interest.js";
import { addCents, applyBps, assertNonNegativeBps, sumCents } from "../src/money.js";
import { stated, userSet } from "../src/resolved.js";
import { simulate } from "../src/simulate.js";
import { card, plan } from "./helpers.js";
import { ID } from "./ids.js";

describe("payoffMonth after a re-charge", () => {
  it("a paid-off debt that is charged again and paid off again reports the later month", () => {
    const r = simulate(
      {
        startMonth: "2027-01",
        debts: [card("a", 1000, 0, { kind: "fixed", amountCents: 1000 })],
        txns: [{ id: ID.txn1, debtId: "a", date: "2027-03-15", amountCents: 2000 }],
      },
      plan(5000, ["a"]),
    );
    expect(r.months.map((m) => m.month)).toEqual(["2027-01", "2027-02", "2027-03"]);
    expect(r.months[2]!.debts[0]!.paymentCents).toBe(2000);
    expect(r.perDebt[0]!.payoffMonth).toBe("2027-03");
    expect(r.payoffMonth).toBe("2027-03");
  });
  it("a credit-only cycle on a paid-off debt keeps the earlier payoff month", () => {
    const r = simulate(
      {
        startMonth: "2027-01",
        debts: [card("a", 1000, 0, { kind: "fixed", amountCents: 1000 })],
        txns: [{ id: ID.txn1, debtId: "a", date: "2027-03-15", amountCents: -500 }],
      },
      plan(5000, ["a"]),
    );
    expect(r.perDebt[0]!.payoffMonth).toBe("2027-01");
  });
});

describe("negative rates are rejected", () => {
  const start = "2027-01";
  it("money helper", () => {
    expect(() => assertNonNegativeBps(-1)).toThrow(RangeError);
    expect(assertNonNegativeBps(0)).toBe(0);
  });
  it("debt APR, min %, promo APR, transfer fee, cycleInterest APR", () => {
    expect(() => simulate({ startMonth: start, debts: [card("a", 100, -1)] }, plan(0))).toThrow(RangeError);
    expect(() =>
      simulate({ startMonth: start, debts: [card("a", 100, 0, { kind: "percent", pctBps: -100, floorCents: 0 })] }, plan(0)),
    ).toThrow(RangeError);
    expect(() =>
      simulate(
        { startMonth: start, debts: [card("a", 100, 0, { kind: "percentPlusInterest", pctBps: -1, floorCents: 0 })] },
        plan(0),
      ),
    ).toThrow(RangeError);
    expect(() =>
      simulate(
        {
          startMonth: start,
          debts: [card("a", 100, 0, undefined, { kind: "reduced", startMonth: start, endMonth: start, aprBps: stated(-5, []) })],
        },
        plan(0),
      ),
    ).toThrow(RangeError);
    expect(() =>
      simulate(
        {
          startMonth: start,
          debts: [card("a", 100, 0, undefined, { kind: "zero", startMonth: start, endMonth: start, transferFeeBps: userSet(-300, []) })],
        },
        plan(0),
      ),
    ).toThrow(RangeError);
    expect(() => cycleInterest({ opening: stated(100, []), apr: stated(-1, []), month: start })).toThrow(RangeError);
  });
});

describe("overflow throws instead of drifting", () => {
  it("checked helpers", () => {
    expect(() => addCents(Number.MAX_SAFE_INTEGER, 1)).toThrow(RangeError);
    expect(() => sumCents([Number.MAX_SAFE_INTEGER, 1, -1])).toThrow(RangeError);
    expect(applyBps(100, 0)).toBe(0);
  });
  it("a simulation whose totals overflow throws a RangeError", () => {
    const huge = Math.floor(Number.MAX_SAFE_INTEGER / 2) + 1;
    // two debts that each fit, paid in full in month 1: total paid exceeds the safe range
    expect(() =>
      simulate(
        {
          startMonth: "2027-01",
          debts: [card("a", huge, 0, { kind: "fixed", amountCents: huge }), card("b", huge, 0, { kind: "fixed", amountCents: huge })],
        },
        plan(0),
      ),
    ).toThrow(RangeError);
  });
});
