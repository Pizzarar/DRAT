import { describe, expect, it } from "vitest";
import { stated, userSet } from "../src/resolved.js";
import { simulate } from "../src/simulate.js";
import { strategyOrder, type OpenDebt } from "../src/strategies/order.js";
import { runStrategy } from "../src/strategies/promoGuard.js";
import type { Plan, Strategy } from "../src/types.js";
import { card, collectDerived } from "./helpers.js";

const P = (budgetCents: number, strategy?: Strategy): Plan => {
  const p: Plan = { monthlyBudget: userSet(budgetCents, [], { label: "Monthly budget" }) };
  if (strategy !== undefined) p.strategy = strategy;
  return p;
};
const od = (id: string, owedCents: number, minPaymentCents: number, aprBps: number): OpenDebt => ({
  debt: card(id, owedCents, aprBps),
  owedCents,
  minPaymentCents,
  aprBps,
});
const ctx = (...open: OpenDebt[]) => ({ month: "2027-01", open });

describe("strategyOrder", () => {
  const a = od("a", 50000, 2500, 1800);
  const b = od("b", 20000, 2000, 1800); // same APR as a, smaller balance
  const c = od("c", 90000, 1000, 2999);
  const d = od("d", 20000, 4000, 900);
  it("avalanche: highest APR, then smaller balance, then id", () => {
    expect(strategyOrder(ctx(a, b, c, d), "avalanche")).toEqual(["c", "b", "a", "d"]);
    expect(strategyOrder(ctx(od("y", 100, 1, 1000), od("x", 100, 1, 1000)), "avalanche")).toEqual(["x", "y"]);
  });
  it("snowball: smallest balance, then higher APR, then id", () => {
    expect(strategyOrder(ctx(a, b, c, d), "snowball")).toEqual(["b", "d", "a", "c"]);
  });
  it("cashflow: lowest balance ÷ minimum (exact), then id; $0 minimum last", () => {
    // ratios: a 20, b 10, c 90, d 5
    expect(strategyOrder(ctx(a, b, c, d), "cashflow")).toEqual(["d", "b", "a", "c"]);
    const z = od("z", 100, 0, 3000);
    const e = od("e", 30000, 3000, 0); // ratio 10 = b's → id tie-break
    expect(strategyOrder(ctx(z, e, b, c), "cashflow")).toEqual(["b", "e", "c", "z"]);
  });
  it("custom: listed first (only open ones), then the rest in avalanche order", () => {
    expect(strategyOrder(ctx(a, b, c, d), { custom: ["d", "gone"] })).toEqual(["d", "c", "b", "a"]);
    expect(strategyOrder(ctx(a, b, c, d), { custom: [] })).toEqual(strategyOrder(ctx(a, b, c, d), "avalanche"));
  });
});

describe("strategies in the simulator", () => {
  const fx = () => [
    card("visa", 500000, 2400, { kind: "fixed", amountCents: 10000 }),
    card("car", 100000, 600, { kind: "fixed", amountCents: 5000 }),
    card("mc", 300000, 1800, { kind: "fixed", amountCents: 7500 }),
  ];
  it("avalanche < snowball total interest on a fixture where they differ (to the cent)", () => {
    const av = simulate({ startMonth: "2027-01", debts: fx() }, P(50000, "avalanche"));
    const sb = simulate({ startMonth: "2027-01", debts: fx() }, P(50000, "snowball"));
    expect(av.totals.totalInterest.value).toBe(170366);
    expect(sb.totals.totalInterest.value).toBe(205943);
    expect(av.totals.totalInterest.value).toBeLessThan(sb.totals.totalInterest.value);
    // month 1: avalanche puts all extra on visa (24%), snowball on car (smallest)
    const extra = (r: typeof av, id: string) => {
      const x = r.months[0]!.debts.find((d) => d.debtId === id)!;
      return x.paymentCents - x.minPaymentCents;
    };
    expect(extra(av, "visa")).toBe(50000 - 22500);
    expect(extra(sb, "car")).toBe(50000 - 22500);
    expect(av.strategy).toBe("avalanche");
  });
  it("default strategy is avalanche; legacy plan.order = custom", () => {
    const def = simulate({ startMonth: "2027-01", debts: fx() }, P(50000));
    const av = simulate({ startMonth: "2027-01", debts: fx() }, P(50000, "avalanche"));
    expect(def.totals.totalInterest.value).toBe(av.totals.totalInterest.value);
    const legacy = simulate({ startMonth: "2027-01", debts: fx() }, { ...P(50000), order: ["car"] });
    const custom = simulate({ startMonth: "2027-01", debts: fx() }, P(50000, { custom: ["car"] }));
    expect(legacy.strategy).toEqual({ custom: ["car"] });
    const pays = (r: typeof legacy) => r.months.map((m) => m.debts.map((d) => [d.debtId, d.paymentCents, d.closingCents]));
    expect(pays(legacy)).toEqual(pays(custom));
    expect(pays(legacy)).not.toEqual(pays(av));
    // strategy wins over order
    const both = simulate({ startMonth: "2027-01", debts: fx() }, { ...P(50000, "snowball"), order: ["visa"] });
    expect(both.strategy).toBe("snowball");
  });
  it("cashflow targets the lowest balance ÷ minimum, which differs from snowball", () => {
    const debts = () => [
      card("small", 100000, 1500, { kind: "fixed", amountCents: 1000 }), // ratio 100
      card("loan", 200000, 1500, { kind: "fixed", amountCents: 10000 }), // ratio 20
    ];
    const cf = simulate({ startMonth: "2027-01", debts: debts() }, P(31000, "cashflow"));
    const sb = simulate({ startMonth: "2027-01", debts: debts() }, P(31000, "snowball"));
    const extraOn = (r: typeof cf) => r.months[0]!.debts.find((d) => d.paymentCents > d.minPaymentCents)!.debtId;
    expect(extraOn(cf)).toBe("loan");
    expect(extraOn(sb)).toBe("small");
    const first = (r: typeof cf) => r.perDebt.filter((d) => d.payoffMonth).sort((x, y) => (x.payoffMonth! < y.payoffMonth! ? -1 : 1))[0]!.debtId;
    expect(first(cf)).toBe("loan");
  });
  it("avalanche ranks a promo debt by its charged rate and re-ranks when the promo ends", () => {
    const debts = [
      card("a", 400000, 2000, { kind: "fixed", amountCents: 5000 }),
      card("b", 400000, 2500, { kind: "fixed", amountCents: 5000 }, {
        kind: "reduced",
        startMonth: "2027-01",
        endMonth: "2027-02",
        aprBps: stated(500, []),
      }),
    ];
    const r = simulate({ startMonth: "2027-01", debts }, P(40000, "avalanche"));
    const target = (i: number) => r.months[i]!.debts.find((d) => d.paymentCents > d.minPaymentCents)!.debtId;
    expect([target(0), target(1), target(2), target(3)]).toEqual(["a", "a", "b", "b"]);
  });
  it("rejects bad strategies", () => {
    const debts = fx();
    expect(() => simulate({ startMonth: "2027-01", debts }, P(1, "bogus" as never))).toThrow(RangeError);
    expect(() => simulate({ startMonth: "2027-01", debts }, P(1, { custom: ["nope"] }))).toThrow(RangeError);
    expect(() => simulate({ startMonth: "2027-01", debts }, P(1, { custom: ["car", "car"] }))).toThrow(RangeError);
    expect(() => simulate({ startMonth: "2027-01", debts }, P(1), { priority: [{ debtId: "x", untilMonth: "2027-02" }] })).toThrow(RangeError);
  });
});

describe("promo-cliff guard (deferred promos)", () => {
  const promo = (end: string, storeApr = 2699) => [
    card("visa", 300000, 2400, { kind: "fixed", amountCents: 5000 }),
    card("store", 240000, storeApr, { kind: "fixed", amountCents: 2500 }, { kind: "deferred", startMonth: "2027-01", endMonth: end }),
  ];
  it("adopts the override when the cliff would otherwise hit", () => {
    const input = { startMonth: "2027-01", debts: promo("2027-06") };
    const base = simulate(input, P(60000, "avalanche"));
    const storeBack = base.perDebt.find((d) => d.debtId === "store")!.backInterest.value;
    expect(storeBack).toBeGreaterThan(0); // avalanche ranks the 0%-charged store card last → cliff hits
    const g = runStrategy(input, P(60000, "avalanche"));
    const v = g.promoGuard.value;
    expect(v.adopted).toBe(true);
    expect(v.targets).toEqual([{ debtId: "store", untilMonth: "2027-06" }]);
    expect(v.baseInterestCents).toBe(64749);
    expect(v.chosenInterestCents).toBe(45890);
    expect(v.baseInterestCents).toBe(base.totals.totalInterest.value + storeBack);
    expect(g.totals.totalInterest.value + g.totals.totalBackInterest.value).toBe(45890);
    expect(g.totals.totalBackInterest.value).toBe(0);
    expect(g.priority).toEqual(v.targets);
    expect(g.promoGuard.source).toBe("derived");
    expect(g.promoGuard.math!.inputs.map((x) => x.value)).toEqual([64749, 45890]);
    // the override targets store while it is before the cliff
    const m0 = g.months[0]!.debts.find((d) => d.debtId === "store")!;
    expect(m0.paymentCents).toBe(60000 - 5000);
  });
  it("does not adopt (or even simulate) when the cliff is avoided anyway", () => {
    const g = runStrategy({ startMonth: "2027-01", debts: promo("2027-12") }, P(60000, "avalanche"));
    expect(g.promoGuard.value).toEqual({
      adopted: false,
      targets: [],
      checks: [],
      baseInterestCents: 19896,
      chosenInterestCents: 19896,
    });
    expect(g.totals.totalBackInterest.value).toBe(0);
    expect(g.promoGuard.math!.formula).toMatch(/no override needed/);
  });
  it("evaluates but keeps the base when the override costs more (low shadow rate)", () => {
    const input = { startMonth: "2027-01", debts: promo("2027-06", 500) };
    const g = runStrategy(input, P(60000, "avalanche"));
    const [check] = g.promoGuard.value.checks;
    expect(check!.adopted).toBe(false);
    expect(check!.overrideInterestCents).toBeGreaterThanOrEqual(check!.baseInterestCents);
    expect(g.promoGuard.value.adopted).toBe(false);
    expect(g).toMatchObject({ priority: [] });
    expect(g.months).toEqual(simulate(input, P(60000, "avalanche")).months);
  });
  it("every derived value in a guarded run has math", () => {
    const g = runStrategy({ startMonth: "2027-01", debts: promo("2027-06") }, P(60000, "snowball"));
    for (const d of collectDerived(g)) {
      expect(typeof d.math?.formula === "string" && (d.math.formula as string).length > 0).toBe(true);
      expect(Array.isArray(d.math?.inputs)).toBe(true);
    }
  });
});
