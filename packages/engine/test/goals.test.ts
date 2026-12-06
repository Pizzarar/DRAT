import { describe, expect, it } from "vitest";
import { freeCashSoonest, leastInterest, payoffByDate, planPayoff, saveByDate } from "../src/goals.js";
import { stated, userSet } from "../src/resolved.js";
import { simulate } from "../src/simulate.js";
import type { Plan, SimInput, Strategy } from "../src/types.js";
import { savingsInterest } from "../src/waterfall.js";
import { card, collectDerived } from "./helpers.js";

const P = (budgetCents: number, strategy?: Strategy, extra: Partial<Plan> = {}): Plan => {
  const p: Plan = { monthlyBudget: userSet(budgetCents, [], { label: "Monthly budget" }), ...extra };
  if (strategy !== undefined) p.strategy = strategy;
  return p;
};
// visa $5,000 @ 24%, car $1,000 @ 6%, mc $3,000 @ 18%; minimums $225 total.
const fx = (): SimInput => ({
  startMonth: "2027-01",
  debts: [
    card("visa", 500000, 2400, { kind: "fixed", amountCents: 10000 }),
    card("car", 100000, 600, { kind: "fixed", amountCents: 5000 }),
    card("mc", 300000, 1800, { kind: "fixed", amountCents: 7500 }),
  ],
});
const promoFx = (): SimInput => ({
  startMonth: "2027-01",
  debts: [
    card("visa", 300000, 2400, { kind: "fixed", amountCents: 5000 }),
    card("store", 240000, 2699, { kind: "fixed", amountCents: 2500 }, { kind: "deferred", startMonth: "2027-01", endMonth: "2027-06" }),
  ],
});
const allDerivedHaveMath = (x: unknown) => {
  const all = collectDerived(x);
  expect(all.length).toBeGreaterThan(0);
  for (const d of all) {
    expect(typeof d.math?.formula === "string" && (d.math.formula as string).trim().length > 0).toBe(true);
    expect(Array.isArray(d.math?.inputs)).toBe(true);
  }
};

describe("planPayoff", () => {
  it("avalanche (default) ≤ snowball; interestDeltaCents = snowball − avalanche with math", () => {
    const pp = planPayoff(fx(), P(50000));
    const { avalanche, snowball, interestDeltaCents } = pp.compare;
    expect(pp.result.strategy).toBe("avalanche");
    expect(avalanche.interest.value).toBe(170366);
    expect(snowball.interest.value).toBe(205943);
    expect(avalanche.interest.value).toBeLessThanOrEqual(snowball.interest.value);
    expect(interestDeltaCents.value).toBe(35577);
    expect(interestDeltaCents.value).toBe(snowball.interest.value - avalanche.interest.value);
    expect(interestDeltaCents.source).toBe("derived");
    expect(interestDeltaCents.math!.inputs).toEqual([snowball.interest, avalanche.interest]);
    expect(avalanche.totals).toBe(pp.result.totals); // chosen = avalanche → reused, not re-run
    expect(pp.result.payoffMonth).toBe("2028-10");
    allDerivedHaveMath(pp);
  });
  it("chosen strategy follows the plan; compare still covers both", () => {
    const pp = planPayoff(fx(), P(50000, "cashflow"));
    expect(pp.result.strategy).toBe("cashflow");
    expect(pp.compare.interestDeltaCents.value).toBe(35577);
  });
  it("with a deferred promo, compare uses the promo-guarded runs (interest incl. back interest)", () => {
    const pp = planPayoff(promoFx(), P(60000));
    expect(pp.result.promoGuard.value.adopted).toBe(true);
    expect(pp.compare.avalanche.interest.value).toBe(45890);
    expect(pp.compare.avalanche.promoGuardAdopted).toBe(true);
    allDerivedHaveMath(pp);
  });
});

describe("leastInterest / freeCashSoonest", () => {
  it("leastInterest picks the minimum (avalanche here) with math over every candidate", () => {
    const a = leastInterest(fx(), P(50000));
    expect(a.strategy.value).toBe("avalanche");
    expect(a.interest.value).toBe(170366);
    expect(a.candidates.map((c) => c.interest.value)).toEqual([170366, 205943, 205943]);
    expect(a.strategy.math!.inputs).toHaveLength(3);
    allDerivedHaveMath(a);
  });
  it("leastInterest ties → avalanche (single debt: every strategy is identical)", () => {
    const a = leastInterest({ startMonth: "2027-01", debts: [card("only", 100000, 2400)] }, P(5000));
    expect(new Set(a.candidates.map((c) => c.interest.value)).size).toBe(1);
    expect(a.strategy.value).toBe("avalanche");
  });
  it("freeCashSoonest: earliest first payoff; tie → larger freed minimum; reports month and freed $/month", () => {
    const a = freeCashSoonest(fx(), P(50000));
    // snowball and cashflow both pay car off in 2027-04 freeing its $50 minimum; tie on freed → lower interest → snowball (equal) → first listed
    expect(a.candidates.map((c) => [c.strategy, c.firstPayoffMonth.value, c.freedCents.value])).toEqual([
      ["avalanche", "2028-04", 10000],
      ["snowball", "2027-04", 5000],
      ["cashflow", "2027-04", 5000],
    ]);
    expect(a.strategy.value).toBe("snowball");
    expect(a.month.value).toBe("2027-04");
    expect(a.freedCents.value).toBe(5000);
    allDerivedHaveMath(a);
  });
  it("freeCashSoonest tie on month → larger freed minimum wins", () => {
    // a, b: $1,000 at 0%; a min $10 (ratio 100), b min $100 (ratio 10). Avalanche/snowball tie → id → a first;
    // cashflow → b first. Budget $1,100 pays the target off in month 1 either way.
    const input: SimInput = {
      startMonth: "2027-01",
      debts: [card("a", 100000, 0, { kind: "fixed", amountCents: 1000 }), card("b", 100000, 0, { kind: "fixed", amountCents: 10000 })],
    };
    const r = freeCashSoonest(input, P(110000));
    const byS = Object.fromEntries(r.candidates.map((c) => [c.strategy, [c.firstPayoffMonth.value, c.freedCents.value]]));
    expect(byS).toEqual({ avalanche: ["2027-01", 1000], snowball: ["2027-01", 1000], cashflow: ["2027-01", 10000] });
    expect(r.strategy.value).toBe("cashflow");
    expect(r.freedCents.value).toBe(10000);
  });
});

describe("payoffByDate", () => {
  const paidBy = (input: SimInput, budget: number, target: string) => {
    const r = simulate(input, P(budget));
    return r.payoffMonth !== null && r.payoffMonth <= target && r.months.every((m) => m.budgetShortfallCents === 0);
  };
  it("returns the minimum: it meets the date, −$1 and −1¢ miss (checked with an independent simulate)", () => {
    const a = payoffByDate(fx(), P(50000), "2028-06");
    expect(a.found).toBe(true);
    if (!a.found) return;
    const b = a.budgetCents.value;
    expect(b).toBe(57826);
    expect(paidBy(fx(), b, "2028-06")).toBe(true);
    expect(paidBy(fx(), b - 100, "2028-06")).toBe(false);
    expect(paidBy(fx(), b - 1, "2028-06")).toBe(false);
    expect(a.result.payoffMonth! <= "2028-06").toBe(true);
    expect(a.result.months.at(-1)!.month <= "2028-06").toBe(true);
    expect(a.budgetCents.source).toBe("derived");
    expect(a.budgetCents.math!.formula).toMatch(/57826¢ meets it, 57825¢ misses/);
    expect(a.result.totals.totalPaid.math!.inputs.length).toBeGreaterThan(0);
    allDerivedHaveMath(a);
  });
  it("with a deferred promo + guard: minimum meets, −1¢ misses (via the same solver run)", () => {
    const a = payoffByDate(promoFx(), P(0), "2027-09");
    expect(a.found).toBe(true);
    if (!a.found) return;
    const b = a.budgetCents.value;
    for (const [budget, want] of [[b, true], [b - 1, false], [b - 100, false]] as const) {
      const again = payoffByDate(promoFx(), P(0), "2027-09", { maxBudgetCents: budget });
      expect(again.found).toBe(want);
    }
  });
  it("an EF floor raises the required amount (the floor is funded first)", () => {
    const plain = payoffByDate(fx(), P(0), "2028-06");
    const withEf = payoffByDate({ ...fx(), monthlyExpenses: stated(150000, []) }, P(0), "2028-06");
    expect(plain.found && withEf.found).toBe(true);
    if (plain.found && withEf.found) expect(withEf.budgetCents.value).toBeGreaterThan(plain.budgetCents.value);
  });
  it("null with a reason: target before start, beyond the cap, or the search bound misses", () => {
    const before = payoffByDate(fx(), P(0), "2026-12");
    expect(before).toMatchObject({ found: false, budgetCents: null });
    if (!before.found) expect(before.reason).toMatch(/before the first simulated month/);
    const far = payoffByDate({ ...fx(), maxMonths: 12 }, P(0), "2028-01");
    if (!far.found) expect(far.reason).toMatch(/12-month simulation cap/);
    expect(far.found).toBe(false);
    const bound = payoffByDate(fx(), P(0), "2027-01", { maxBudgetCents: 100000 });
    expect(bound).toEqual({
      found: false,
      budgetCents: null,
      reason: "even the search bound of 100000¢ a month does not have every debt $0 by the end of 2027-01",
      searchBoundCents: 100000,
    });
    expect(() => payoffByDate(fx(), P(0), "2027-13")).toThrow(RangeError);
  });
});

describe("waterfall: emergency-fund floor, savings", () => {
  it("unfunded EF floor: extra goes to savings until the floor is met, only then to debt (switch in 2027-06)", () => {
    const r = simulate({ ...fx(), monthlyExpenses: stated(150000, []) }, P(50000));
    expect(r.efFloor).toMatchObject({ value: 150000, source: "assumed" });
    const rows = r.months.slice(0, 7).map((m) => [m.month, m.efDepositCents, m.paymentsCents - m.minimumsCents, m.savingsBalanceCents]);
    expect(rows).toEqual([
      ["2027-01", 27500, 0, 27500],
      ["2027-02", 27500, 0, 55000],
      ["2027-03", 27500, 0, 82500],
      ["2027-04", 27500, 0, 110000],
      ["2027-05", 27500, 0, 137500],
      ["2027-06", 12500, 15000, 150000], // switch month: the floor is topped up, the rest goes to debt
      ["2027-07", 0, 27500, 150000],
    ]);
    const firstExtra = r.months.find((m) => m.paymentsCents > m.minimumsCents)!.month;
    expect(firstExtra).toBe("2027-06");
    expect(r.totals.totalEfDeposits.value).toBe(150000);
    expect(r.totals.endingSavings.value).toBe(150000 + r.totals.totalSavingsDeposits.value);
  });
  it("plan.efFloor overrides the default; savings already ≥ floor → no EF deposits", () => {
    const user = userSet(40000, [], { label: "My EF floor" });
    const r = simulate({ ...fx(), monthlyExpenses: stated(150000, []), savingsStart: stated(30000, []) }, P(50000, undefined, { efFloor: user }));
    expect(r.efFloor).toBe(user);
    expect(r.months[0]!.efDepositCents).toBe(10000);
    expect(r.months[1]!.efDepositCents).toBe(0);
    const full = simulate({ ...fx(), savingsStart: stated(500000, []), monthlyExpenses: stated(150000, []) }, P(50000));
    expect(full.months.every((m) => m.efDepositCents === 0)).toBe(true);
  });
  it("no monthly expenses → floor assumed $0; savings start assumed $0", () => {
    const r = simulate(fx(), P(50000));
    expect(r.efFloor).toMatchObject({ value: 0, source: "assumed" });
    expect(r.savingsStart).toMatchObject({ value: 0, source: "assumed" });
    expect(r.months.every((m) => m.efDepositCents === 0 && m.savingsBalanceCents === 0 || m.savingsDepositCents > 0)).toBe(true);
  });
  it("savings APY: balance × rate ÷ 12 half-even, monthly compounding, interest before deposits", () => {
    expect(savingsInterest(100000, 400)).toBe(333); // 333.33
    expect(savingsInterest(30000, 400)).toBe(100);
    expect(savingsInterest(15000, 400)).toBe(50);
    expect(savingsInterest(45000, 100)).toBe(38); // 37.5 → 38 (even)
    expect(savingsInterest(75000, 100)).toBe(62); // 62.5 → 62 (even)
    const r = simulate(
      { startMonth: "2027-01", debts: [], savingsStart: stated(100000, []), savingsApy: stated(400, []), throughMonth: "2027-03" },
      P(0),
    );
    expect(r.months.map((m) => [m.savingsInterestCents, m.savingsBalanceCents])).toEqual([
      [333, 100333],
      [334, 100667], // 100333 × 0.04/12 = 334.44
      [336, 101003], // 100667 × 0.04/12 = 335.56
    ]);
    expect(r.totals.totalSavingsInterest.value).toBe(1003);
    expect(r.totals.endingSavings.value).toBe(101003);
  });
  it("throughMonth keeps simulating after payoff; leftover budget goes to savings", () => {
    const r = simulate(
      { startMonth: "2027-01", debts: [card("a", 2500, 0, { kind: "fixed", amountCents: 1000 })], throughMonth: "2027-03" },
      P(10000),
    );
    expect(r.months.map((m) => [m.month, m.savingsDepositCents, m.savingsBalanceCents])).toEqual([
      ["2027-01", 7500, 7500],
      ["2027-02", 10000, 17500],
      ["2027-03", 10000, 27500],
    ]);
    expect(r.payoffMonth).toBe("2027-01");
  });
  it("rejects negative savings / EF inputs", () => {
    expect(() => simulate({ ...fx(), savingsStart: stated(-1, []) }, P(0))).toThrow(RangeError);
    expect(() => simulate({ ...fx(), savingsApy: stated(-1, []) }, P(0))).toThrow(RangeError);
    expect(() => simulate({ ...fx(), monthlyExpenses: stated(-1, []) }, P(0))).toThrow(RangeError);
    expect(() => simulate(fx(), P(0, undefined, { efFloor: userSet(-1, []) }))).toThrow(RangeError);
    expect(() => simulate({ ...fx(), throughMonth: "2027-1" }, P(0))).toThrow(RangeError);
  });
});

describe("saveByDate", () => {
  const input = (): SimInput => ({ ...fx(), monthlyExpenses: stated(150000, []), savingsApy: stated(400, []) });
  const savedBy = (budget: number) => {
    const r = simulate({ ...input(), throughMonth: "2029-12" }, P(budget));
    const row = r.months.find((m) => m.month === "2029-12")!;
    return row.savingsBalanceCents >= 500000 && r.months.filter((m) => m.month <= "2029-12").every((m) => m.budgetShortfallCents === 0);
  };
  it("minimum budget to have $5,000 saved by 2029-12 under the waterfall; −1¢ misses; implied monthly deposit", () => {
    const a = saveByDate(input(), P(0), 500000, "2029-12");
    expect(a.found).toBe(true);
    if (!a.found) return;
    const b = a.budgetCents.value;
    expect(b).toBe(45880);
    expect(savedBy(b)).toBe(true);
    expect(savedBy(b - 1)).toBe(false);
    expect(savedBy(b - 100)).toBe(false);
    const last = a.result.months.at(-1)!;
    expect(last.month).toBe("2029-12");
    expect(last.savingsBalanceCents).toBeGreaterThanOrEqual(500000);
    expect(a.totalDepositsCents.value).toBe(a.result.totals.totalEfDeposits.value + a.result.totals.totalSavingsDeposits.value);
    expect(a.impliedMonthlyDepositCents.value).toBe(Math.round(a.totalDepositsCents.value / 36));
    expect(a.impliedMonthlyDepositCents.value).toBe(13325);
    allDerivedHaveMath(a);
  });
  it("already saved: the answer is the budget that covers the minimums", () => {
    const a = saveByDate({ ...fx(), savingsStart: stated(600000, []) }, P(0), 500000, "2027-03");
    expect(a.found && a.budgetCents.value).toBe(22500);
  });
  it("target before start → null with a reason", () => {
    const a = saveByDate(fx(), P(0), 1, "2026-01");
    expect(a.found).toBe(false);
  });
});
