// E4–E5 review lows (rn-a78deaab0a39): one test per finding.
import { describe, expect, it } from "vitest";
import { freeCashBetter, payoffByDate, saveByDate, type FreeCashCandidate } from "../src/goals.js";
import { cycleInterest, withPlannedPayment } from "../src/interest.js";
import { assumed, derived, stated, userSet } from "../src/resolved.js";
import { guardStepText } from "../src/strategies/promoGuard.js";
import type { Plan, SimInput } from "../src/types.js";
import { card } from "./helpers.js";

const P = (budgetCents: number): Plan => ({ monthlyBudget: userSet(budgetCents, [], { label: "Monthly budget" }) });

describe("low 1: freeCashSoonest tie-break ranks a capped run after an uncapped one", () => {
  const cand = (capped: boolean, interest: number): FreeCashCandidate => ({
    strategy: capped ? "snowball" : "avalanche",
    firstPayoffMonth: derived<string | null>("2027-01", "first payoff", []),
    freedCents: derived(5000, "freed", []),
    interest: derived(interest, "interest", []),
    capped,
  });
  it("same month and freed minimum: uncapped beats a capped run with lower (truncated) interest", () => {
    expect(freeCashBetter(cand(false, 9000), cand(true, 100))).toBe(true);
    expect(freeCashBetter(cand(true, 100), cand(false, 9000))).toBe(false);
  });
  it("both uncapped (or both capped): lower interest still wins", () => {
    expect(freeCashBetter(cand(false, 100), cand(false, 9000))).toBe(true);
    expect(freeCashBetter(cand(true, 100), cand(true, 9000))).toBe(true);
  });
});

describe("low 2: a $0 answer does not claim '-1¢ misses'", () => {
  it("payoffByDate with nothing owed", () => {
    const a = payoffByDate({ startMonth: "2027-01", debts: [] }, P(0), "2027-06");
    expect(a.found).toBe(true);
    if (!a.found) return;
    expect(a.budgetCents.value).toBe(0);
    expect(a.budgetCents.math!.formula).toContain("0¢ already meets it");
    expect(a.budgetCents.math!.formula).not.toContain("-1¢");
  });
  it("saveByDate with a $0 target and no minimums", () => {
    const a = saveByDate({ startMonth: "2027-01", debts: [] }, P(0), 0, "2027-06");
    expect(a.found).toBe(true);
    if (!a.found) return;
    expect(a.budgetCents.value).toBe(0);
    expect(a.budgetCents.math!.formula).toContain("0¢ already meets it");
    expect(a.budgetCents.math!.formula).not.toContain("-1¢");
  });
  it("a non-zero answer keeps the meets/misses text", () => {
    const input: SimInput = { startMonth: "2027-01", debts: [card("visa", 100000, 2400, { kind: "fixed", amountCents: 2500 })] };
    const a = payoffByDate(input, P(0), "2027-06");
    expect(a.found).toBe(true);
    if (!a.found) return;
    expect(a.budgetCents.math!.formula).toContain(`${a.budgetCents.value}¢ meets it, ${a.budgetCents.value - 1}¢ misses`);
  });
});

describe("low 3: promo-guard step text never states a false inequality", () => {
  it("cheaper override rejected for the month cap → '<' plus the cap reason, kept", () => {
    const t = guardStepText("Store", 5000, "2027-06", 100, 200, true, false);
    expect(t).toBe("Store owes 5000¢ at its 2027-06 cliff: override 100¢ < 200¢ (override hit month cap) → kept");
  });
  it("adopted → '<'; costlier override → '≥', kept", () => {
    expect(guardStepText("Store", 5000, "2027-06", 100, 200, false, true)).toBe(
      "Store owes 5000¢ at its 2027-06 cliff: override 100¢ < 200¢ → adopted",
    );
    expect(guardStepText("Store", 5000, "2027-06", 300, 200, false, false)).toBe(
      "Store owes 5000¢ at its 2027-06 cliff: override 300¢ ≥ 200¢ → kept",
    );
  });
});

describe("low 4: a negative planned payment is rejected (no inverted range)", () => {
  const args = { opening: stated(10000, []), apr: stated(2400, []), month: "2027-01" };
  it("cycleInterest", () => {
    expect(() => cycleInterest({ ...args, plannedPaymentCents: -500 })).toThrow(RangeError);
    const ok = cycleInterest({ ...args, plannedPaymentCents: 500 });
    const basis = ok.math!.inputs[0]!;
    expect(basis.range).toEqual({ lo: 9500, hi: 10000 });
  });
  it("withPlannedPayment", () => {
    const r = cycleInterest(args);
    expect(() => withPlannedPayment(r, -500)).toThrow(RangeError);
    expect(withPlannedPayment(r, 0).math!.inputs[0]!.range).toEqual({ lo: 10000, hi: 10000 });
  });
});

describe("low 5: saveByDate's answer lists the savings rate as an input", () => {
  it("assumed savingsApy appears in budgetCents.math.inputs", () => {
    const apy = assumed(400, { label: "Savings rate", range: { lo: 0, hi: 500 } });
    const input: SimInput = {
      startMonth: "2027-01",
      debts: [card("visa", 100000, 2400, { kind: "fixed", amountCents: 2500 })],
      savingsApy: apy,
    };
    const a = saveByDate(input, P(0), 500000, "2029-12");
    expect(a.found).toBe(true);
    if (!a.found) return;
    expect(a.budgetCents.math!.inputs).toContain(apy);
  });
  it("default (not given) savings rate is listed too, as assumed 0", () => {
    const a = saveByDate({ startMonth: "2027-01", debts: [] }, P(0), 10000, "2027-12");
    expect(a.found).toBe(true);
    if (!a.found) return;
    const rate = a.budgetCents.math!.inputs.find((x) => x.label === "Savings rate (not given: 0%)");
    expect(rate?.source).toBe("assumed");
  });
});
