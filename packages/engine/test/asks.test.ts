import { describe, expect, it } from "vitest";
import { collectAssumptions, findAsks, unknownApr, UNKNOWN_APR_LABEL, type Ask } from "../src/asks.js";
import { leastInterest } from "../src/goals.js";
import { BASIS_LABEL } from "../src/interest.js";
import { assumed, userSet } from "../src/resolved.js";
import { simulate } from "../src/simulate.js";
import type { Plan, SimInput } from "../src/types.js";
import { card, collectDerived } from "./helpers.js";

const P = (budgetCents: number, extra: Partial<Plan> = {}): Plan => ({
  monthlyBudget: userSet(budgetCents, [], { label: "Monthly budget" }),
  ...extra,
});
const named = (id: string, name: string, ...rest: Parameters<typeof card> extends [string, ...infer R] ? R : never) => ({
  ...card(id, ...rest),
  name,
});

// Visa $8,000 (APR unknown), MC $3,000 @ 22%, Store $150 (APR unknown); $600/month.
const cards = (): SimInput => {
  const visa = named("visa", "Visa", 800000, 0, { kind: "fixed", amountCents: 16000 });
  visa.apr = unknownApr();
  const mc = named("mc", "MC", 300000, 2200, { kind: "fixed", amountCents: 6000 });
  const store = named("store", "Store", 15000, 0, { kind: "fixed", amountCents: 2500 });
  store.apr = unknownApr();
  return { startMonth: "2027-01", debts: [visa, mc, store] };
};
const allDerivedHaveMath = (x: unknown) => {
  const all = collectDerived(x);
  expect(all.length).toBeGreaterThan(0);
  for (const d of all) {
    expect(typeof d.math?.formula === "string" && (d.math.formula as string).trim().length > 0).toBe(true);
    expect(Array.isArray(d.math?.inputs)).toBe(true);
  }
};
const assertAskInvariants = (input: SimInput, plan: Plan, asks: readonly Ask[]) => {
  const baseline = leastInterest(input, plan).interest.value;
  for (const a of asks) {
    expect(a.atLo.totalInterest.value).toBeGreaterThanOrEqual(0);
    expect(a.atHi.totalInterest.value).toBeGreaterThanOrEqual(0);
    if (a.kind === "balanceBasis") {
      expect(a.atLo.totalInterest.value).toBeLessThanOrEqual(baseline);
      expect(baseline).toBeLessThanOrEqual(a.atHi.totalInterest.value);
    }
  }
};

describe("unknownApr", () => {
  it("assumed 24.00%, range 10.00%–36.00%, labelled", () => {
    const a = unknownApr();
    expect(a).toEqual({ value: 2400, source: "assumed", range: { lo: 1000, hi: 3600 }, label: UNKNOWN_APR_LABEL });
    expect(unknownApr()).not.toBe(a); // fresh object each call
  });
});

describe("findAsks: the plan's required tests", () => {
  it("missing APR on a tiny balance → no ask; on the largest balance → an ask ranked first, with reasons", () => {
    const asks = findAsks(cards(), P(60000));
    expect(asks.map((a) => a.id)).toEqual(["debt:visa:apr"]);
    const a = asks[0]!;
    expect(a.label).toBe("Visa APR");
    expect(a.question).toBe("What's the APR on Visa? We assumed 24.00% (could be 10.00%–36.00%)");
    expect(a.target).toEqual({ debtId: "visa", field: "apr" });
    expect(a.kind).toBe("input");
    expect(a.method).toBe("rerun");
    expect(a.reasons).toEqual(["payoffMonth", "interest"]);
    const base = leastInterest(cards(), P(60000));
    expect(base.strategy.value).toBe("avalanche");
    expect(base.interest.value).toBe(279028);
    expect(base.result.payoffMonth).toBe("2028-12");
    expect([a.atLo.strategy, a.atLo.payoffMonth, a.atLo.totalInterest.value]).toEqual(["avalanche", "2028-09", 117552]);
    expect([a.atHi.strategy, a.atHi.payoffMonth, a.atHi.totalInterest.value]).toEqual(["avalanche", "2029-02", 411078]);
    // impact = max(|117552 − 279028|, |411078 − 279028|) = 161476
    expect(a.impactCents.value).toBe(Math.max(279028 - 117552, 411078 - 279028));
    expect(a.impactCents.value).toBe(161476);
    expect(a.impactCents.source).toBe("derived");
    expect(a.impactCents.math!.inputs[0]).toBe(a.assumption);
    assertAskInvariants(cards(), P(60000), asks);
  });

  it("below the threshold stays silent; the tiny card is still discovered at a lower threshold", () => {
    const input = cards();
    input.debts[0]!.apr = { ...input.debts[0]!.apr, source: "statement", from: [] } as never; // Visa APR now on file
    delete (input.debts[0]!.apr as { range?: unknown }).range;
    expect(findAsks(input, P(60000))).toEqual([]);
    const low = findAsks(input, P(60000), { interestThresholdCents: 1 });
    expect(low.map((a) => [a.id, a.impactCents.value, a.reasons])).toEqual([["debt:store:apr", 946, ["interest"]]]);
    expect(low[0]!.impactCents.value).toBeLessThan(2500);
    assertAskInvariants(input, P(60000), low);
  });

  it("a strategy flip alone triggers an ask (interest < $25, payoff month unchanged)", () => {
    // d0's APR is uncertain (5.71% ± 0.58%): low end → cashflow wins, high end → avalanche.
    const d0 = named("d0", "Car", 90703, 571, { kind: "fixed", amountCents: 2543 });
    d0.apr = assumed(571, { label: "Car APR (estimate)", range: { lo: 513, hi: 629 } });
    const input: SimInput = {
      startMonth: "2027-01",
      debts: [
        d0,
        named("d1", "Visa", 54279, 1474, { kind: "fixed", amountCents: 6968 }),
        named("d2", "Store", 216180, 648, { kind: "fixed", amountCents: 6013 }, { kind: "zero", startMonth: "2027-01", endMonth: "2027-07" }),
      ],
    };
    const base = leastInterest(input, P(23510));
    const asks = findAsks(input, P(23510));
    expect(asks).toHaveLength(1);
    const a = asks[0]!;
    expect(a.id).toBe("debt:d0:apr");
    expect(a.reasons).toEqual(["strategy"]);
    expect(base.strategy.value).toBe("avalanche");
    expect(a.atLo.strategy).toBe("cashflow");
    expect(a.atHi.strategy).toBe("avalanche");
    expect(a.atLo.payoffMonth).toBe(base.result.payoffMonth);
    expect(a.atHi.payoffMonth).toBe(base.result.payoffMonth);
    expect(a.impactCents.value).toBe(540);
    expect(a.impactCents.value).toBeLessThan(2500);
    expect(a.question).toBe("What's the APR on Car? We assumed 5.71% (could be 5.13%–6.29%)");
    assertAskInvariants(input, P(23510), asks);
  });

  it("a past-cycle balance basis gets its closed-form impact (no re-run)", () => {
    // Visa $8,000 @ 24%, $3,000/month; 2027-01 is observed (actualsThroughMonth) with no dated txns.
    const input: SimInput = {
      startMonth: "2027-01",
      actualsThroughMonth: "2027-01",
      debts: [named("visa", "Visa", 800000, 2400, { kind: "fixed", amountCents: 16000 })],
    };
    const asks = findAsks(input, P(300000));
    expect(asks.map((a) => a.id)).toEqual(["basis:visa:2027-01:interest"]);
    const a = asks[0]!;
    expect(a.kind).toBe("balanceBasis");
    expect(a.method).toBe("closedForm");
    expect(a.target).toEqual({ debtId: "visa", field: "txns", month: "2027-01" });
    expect(a.assumption.label).toBe(BASIS_LABEL);
    // hi = opening 800000; lo = 800000 − 300000 payment = 500000. 31 days.
    // 800000 × 2400 × 31 / 3_650_000 = 16306.85 → 16307; 500000 × … = 10191.78 → 10192.
    expect(a.assumption.range).toEqual({ lo: 500000, hi: 800000 });
    expect(a.impactCents.value).toBe(16307 - 10192);
    expect(a.reasons).toEqual(["interest"]);
    const ledger = simulate(input, P(300000));
    expect(ledger.months[0]!.debts[0]!.interest.value).toBe(16307); // the ledger is at the hi end
    const base = leastInterest(input, P(300000)).interest.value;
    expect(a.atHi.totalInterest.value).toBe(base);
    expect(a.atLo.totalInterest.value).toBe(base - 6115);
    assertAskInvariants(input, P(300000), asks);
    expect(a.question).toBe(
      "Did Visa's balance change during 2027-01? We assumed it stayed at $8,000.00 all cycle (could be as low as $5,000.00); adding that month's transactions settles its interest.",
    );
    // A projected cycle (no actualsThroughMonth) makes no such assumption.
    const projected: SimInput = { ...input };
    delete projected.actualsThroughMonth;
    expect(findAsks(projected, P(300000))).toEqual([]);
  });

  it("plan-level: an assumed monthly budget that moves the payoff month by > 1 month asks; tolerance is respected", () => {
    const input = cards();
    input.debts[0]!.apr = userSet(2400, []);
    input.debts[2]!.apr = userSet(2400, []);
    const plan: Plan = { monthlyBudget: assumed(60000, { label: "Budget (estimate)", range: { lo: 59000, hi: 61000 } }) };
    const asks = findAsks(input, plan);
    expect(asks.map((a) => a.id)).toEqual(["plan:monthlyBudget"]);
    expect(asks[0]!.target).toEqual({ field: "plan.monthlyBudget" });
    expect(asks[0]!.question).toBe("How much can you put toward debts each month? We assumed $600.00 (could be $590.00–$610.00)");
    expect(asks[0]!.reasons).toContain("interest");
    assertAskInvariants(input, plan, asks);
    // Huge thresholds → silent.
    expect(findAsks(input, plan, { interestThresholdCents: 1e9, payoffMonthTolerance: 600 })).toEqual([]);
  });
});

describe("findAsks: ranking, determinism, JSON, math", () => {
  const multi = (): SimInput => {
    const input = cards();
    input.debts[1]!.apr = assumed(2200, { label: "MC APR (estimate)", range: { lo: 1800, hi: 2600 } });
    input.actualsThroughMonth = "2027-01";
    return input;
  };
  it("ranked by impact desc, ties → id", () => {
    const asks = findAsks(multi(), P(60000), { interestThresholdCents: 1 });
    expect(asks.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < asks.length; i++) {
      const p = asks[i - 1]!;
      const c = asks[i]!;
      expect(p.impactCents.value > c.impactCents.value || (p.impactCents.value === c.impactCents.value && p.id < c.id)).toBe(true);
    }
    expect(asks.map((a) => [a.id, a.impactCents.value])).toEqual([
      ["debt:visa:apr", 161476],
      ["debt:mc:apr", 25197],
      ["debt:store:apr", 946],
      ["basis:visa:2027-01:interest", 789],
      ["basis:store:2027-01:interest", 306],
      ["basis:mc:2027-01:interest", 112],
    ]);
    expect(new Set(asks.map((a) => a.id)).size).toBe(asks.length); // de-duplicated by path
    assertAskInvariants(multi(), P(60000), asks);
  });
  it("deterministic and JSON-round-trips", () => {
    const input = multi(); // card() mints fresh source ids per call, so build once
    const plan = P(60000);
    const a1 = findAsks(input, plan, { interestThresholdCents: 1 });
    const a2 = findAsks(input, plan, { interestThresholdCents: 1 });
    expect(a2).toEqual(a1);
    const rt = JSON.parse(JSON.stringify(a1)) as Ask[];
    expect(rt).toEqual(a1);
  });
  it("every derived value in an Ask has math", () => {
    allDerivedHaveMath(findAsks(multi(), P(60000), { interestThresholdCents: 1 }));
  });
  it("does not mutate its inputs", () => {
    const input = multi();
    const plan = P(60000);
    const before = JSON.stringify([input, plan]);
    findAsks(input, plan, { interestThresholdCents: 1 });
    expect(JSON.stringify([input, plan])).toBe(before);
  });
  it("rejects bad options", () => {
    expect(() => findAsks(cards(), P(60000), { interestThresholdCents: -1 })).toThrow(RangeError);
    expect(() => findAsks(cards(), P(60000), { payoffMonthTolerance: 1.5 })).toThrow(RangeError);
  });
});

describe("findAsks: balance-basis baseline consistency & interest invariants (E6 review)", () => {
  it("repro: snowball plan does not leak post-payoff balance-basis deltas into leastInterest's avalanche baseline", () => {
    const input: SimInput = {
      startMonth: "2027-02",
      actualsThroughMonth: "2027-03",
      debts: [
        named("debtA", "Debt A", 1000000, 2400, { kind: "fixed", amountCents: 10000 }),
        named("debtB", "Debt B", 999900, 0, { kind: "fixed", amountCents: 10000 }),
      ],
    };
    const plan = P(1030000, { strategy: "snowball" });
    const base = leastInterest(input, plan);
    expect(base.strategy.value).toBe("avalanche");
    expect(base.interest.value).toBe(18411);

    const asks = findAsks(input, plan);
    // Debt A is paid off in 2027-02 under avalanche, so 2027-03 has no basis ask (was −1734¢ before fix).
    expect(asks.map((a) => a.id)).toEqual(["basis:debtA:2027-02:interest"]);
    expect(asks[0]!.impactCents.value).toBe(18411);
    expect(asks[0]!.atLo.totalInterest.value).toBe(0);
    expect(asks[0]!.atHi.totalInterest.value).toBe(18411);
    assertAskInvariants(input, plan, asks);
  });

  it("holds 0 <= atLo/atHi.totalInterest for every ask and atLo <= baseline <= atHi for balance-basis asks across scenarios", () => {
    const snowballPartial: SimInput = {
      startMonth: "2027-02",
      actualsThroughMonth: "2027-03",
      debts: [
        named("debtA", "Debt A", 1000000, 2400, { kind: "fixed", amountCents: 10000 }),
        named("debtB", "Debt B", 999900, 0, { kind: "fixed", amountCents: 10000 }),
      ],
    };
    const deferredBackPosted: SimInput = {
      startMonth: "2027-01",
      actualsThroughMonth: "2027-01",
      debts: [
        named("promo", "Store Promo", 500000, 2400, { kind: "fixed", amountCents: 10000 }, { kind: "deferred", startMonth: "2027-01", endMonth: "2027-02" }),
      ],
    };
    const deferredPaidBeforeCliff: SimInput = {
      startMonth: "2027-01",
      actualsThroughMonth: "2027-01",
      debts: [
        named("promo", "Store Promo", 500000, 2400, { kind: "fixed", amountCents: 10000 }, { kind: "deferred", startMonth: "2027-01", endMonth: "2027-03" }),
      ],
    };

    const cases: Array<{ input: SimInput; plan: Plan }> = [
      { input: cards(), plan: P(60000) },
      { input: multiWithExpenses(), plan: P(65000, { strategy: "snowball" }) },
      { input: snowballPartial, plan: P(1010000, { strategy: "snowball" }) },
      { input: deferredBackPosted, plan: P(150000) },
      { input: deferredPaidBeforeCliff, plan: P(250000) },
    ];

    for (const { input, plan } of cases) {
      const asks = findAsks(input, plan, { interestThresholdCents: 1, payoffMonthTolerance: 0 });
      assertAskInvariants(input, plan, asks);
      if (asks.length > 0) allDerivedHaveMath(asks);
    }

    // Verify deferred shadow basis formula has no dead suffix when emitted and stays silent when paid off before cliff.
    const shadowAsks = findAsks(deferredBackPosted, P(150000), { interestThresholdCents: 1 });
    expect(shadowAsks.map((a) => a.id)).toEqual(["basis:promo:2027-01:shadow"]);
    expect(shadowAsks[0]!.impactCents.math!.formula).not.toContain("back interest never posted");
    expect(findAsks(deferredPaidBeforeCliff, P(250000), { interestThresholdCents: 1 })).toEqual([]);
  });
});

function multiWithExpenses(): SimInput {
  const input = cards();
  input.actualsThroughMonth = "2027-02";
  input.monthlyExpenses = assumed(150000, { label: "Monthly expenses", range: { lo: 100000, hi: 250000 } });
  input.savingsStart = assumed(20000, { label: "Savings start", range: { lo: 0, hi: 80000 } });
  return input;
}

describe("collectAssumptions", () => {
  it("finds an observed cycle's balance basis with its interest as parent, and input values by identity", () => {
    const input: SimInput = {
      startMonth: "2027-01",
      actualsThroughMonth: "2027-01",
      debts: [named("visa", "Visa", 800000, 0, { kind: "fixed", amountCents: 16000 })],
    };
    input.debts[0]!.apr = unknownApr();
    const r = simulate(input, P(60000));
    const found = collectAssumptions(r);
    const basis = found.filter((f) => f.node.label === BASIS_LABEL);
    expect(basis).toHaveLength(1);
    expect(basis[0]!.parent).toBe(r.months[0]!.debts[0]!.interest);
    expect(found.some((f) => f.node === input.debts[0]!.apr)).toBe(true);
  });
});
