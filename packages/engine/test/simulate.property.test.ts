import { describe, expect, it } from "vitest";
import { addMonths } from "../src/calendar.js";
import { stated, userSet } from "../src/resolved.js";
import { simulate } from "../src/simulate.js";
import type { DatedTxn, Debt, MinPaymentRule, Promo, SimInput, SimResult } from "../src/types.js";
import { card, collectDerived, plan, rng } from "./helpers.js";
import { uuid7 } from "./ids.js";

function randomCase(seed: number): { input: SimInput; budget: number; order: string[] } {
  const r = rng(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const start = `202${int(6, 9)}-${String(int(1, 12)).padStart(2, "0")}`;
  const debts: Debt[] = [];
  const txns: DatedTxn[] = [];
  const nDebts = int(1, 4);
  for (let i = 0; i < nDebts; i++) {
    const id = `d${i}`;
    const ruleKind = int(0, 2);
    const rule: MinPaymentRule =
      ruleKind === 0
        ? { kind: "fixed", amountCents: int(0, 20000) }
        : ruleKind === 1
          ? { kind: "percent", pctBps: int(0, 500), floorCents: int(0, 4000) }
          : { kind: "percentPlusInterest", pctBps: int(0, 300), floorCents: int(0, 4000) };
    let promo: Promo | undefined;
    const pk = int(0, 3);
    if (pk > 0) {
      const s = addMonths(start, int(-3, 4));
      const p: Promo = { kind: pk === 1 ? "deferred" : pk === 2 ? "zero" : "reduced", startMonth: s, endMonth: addMonths(s, int(0, 18)) };
      if (p.kind === "reduced") p.aprBps = stated(int(0, 1500), []);
      if (int(0, 1) === 1) p.transferFeeBps = userSet(int(0, 500), []);
      if (p.kind === "deferred" && int(0, 1) === 1) p.shadowAccruedBefore = stated(int(0, 20000), []);
      promo = p;
    }
    debts.push(card(id, int(0, 600000), int(0, 3600), rule, promo));
    const nT = int(0, 4);
    for (let k = 0; k < nT; k++) {
      const m = addMonths(start, int(-1, 6));
      txns.push({
        id: uuid7(seed * 100 + i * 10 + k),
        debtId: id,
        date: `${m}-${String(int(1, 28)).padStart(2, "0")}`,
        amountCents: int(-30000, 80000),
      });
    }
  }
  const input: SimInput = { startMonth: start, debts };
  if (txns.length > 0 && int(0, 3) > 0) input.txns = txns;
  if (int(0, 1) === 1) input.actualsThroughMonth = addMonths(start, int(0, 3));
  const order = debts.map((d) => d.id).sort(() => r() - 0.5);
  return { input, budget: int(0, 80000), order };
}

function checkConservation(res: SimResult, input: SimInput) {
  let allPaid = 0;
  let allRhs = 0;
  for (const d of input.debts) {
    const rows = res.months.flatMap((m) => m.debts.filter((x) => x.debtId === d.id));
    const s = (f: (x: (typeof rows)[number]) => number) => rows.reduce((a, x) => a + f(x), 0);
    const paid = s((x) => x.paymentCents);
    const interest = s((x) => x.interest.value);
    const back = s((x) => x.backInterest?.value ?? 0);
    const fees = s((x) => x.fee?.value ?? 0);
    const charges = s((x) => x.chargesCents);
    const ending = rows.length > 0 ? rows.at(-1)!.closingCents : d.balance.value;
    // Σ payments = starting balance + interest + back interest + fees + charges − ending balance
    expect(paid).toBe(d.balance.value + interest + back + fees + charges - ending);
    const t = res.perDebt.find((p) => p.debtId === d.id)!;
    expect([t.paid.value, t.interest.value, t.backInterest.value, t.fees.value, t.charges.value, t.endingCents]).toEqual([
      paid,
      interest,
      back,
      fees,
      charges,
      ending,
    ]);
    allPaid += paid;
    allRhs += d.balance.value + interest + back + fees + charges - ending;
    // row-level continuity: closing = opening + interest + fee + charges − payment + back
    for (const x of rows) {
      expect(x.closingCents).toBe(
        x.openingCents + x.interest.value + (x.fee?.value ?? 0) + x.chargesCents - x.paymentCents + (x.backInterest?.value ?? 0),
      );
      expect(x.paymentCents).toBeGreaterThanOrEqual(x.minPaymentCents);
      expect(Number.isSafeInteger(x.closingCents) && Number.isSafeInteger(x.interest.value)).toBe(true);
    }
  }
  expect(allPaid).toBe(allRhs);
  expect(res.totals.totalPaid.value).toBe(allPaid);
  // budget accounting each month
  for (const m of res.months) {
    if (m.budgetShortfallCents > 0) {
      expect(m.paymentsCents).toBe(m.minimumsCents);
      expect(m.budgetShortfallCents).toBe(m.minimumsCents - m.budgetCents);
      expect(m.savingsDepositCents).toBe(0);
    } else {
      expect(m.paymentsCents + m.savingsDepositCents).toBe(m.budgetCents);
    }
  }
}

describe("property: conservation to the cent (seeded)", () => {
  const SEEDS = Array.from({ length: 250 }, (_, i) => 0x5eed + i * 7919);
  it.each(SEEDS.map((s) => [s]))("seed %i", (seed) => {
    const { input, budget, order } = randomCase(seed);
    const p = plan(budget, order);
    const res = simulate(input, p);
    checkConservation(res, input);
    // deterministic + JSON-serialisable
    expect(simulate(input, p)).toEqual(res);
    expect(JSON.parse(JSON.stringify(res))).toEqual(res);
    // every derived value carries math
    for (const d of collectDerived(res)) {
      expect(typeof d.math?.formula === "string" && d.math.formula.length > 0).toBe(true);
      expect(Array.isArray(d.math?.inputs)).toBe(true);
    }
  });

  it("no-txn case satisfies the plain identity Σpay = Σstart + interest + back + fees − Σend", () => {
    let checked = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const { input, budget, order } = randomCase(seed);
      delete input.txns;
      const res = simulate(input, plan(budget, order));
      const start = input.debts.reduce((a, d) => a + d.balance.value, 0);
      const end = res.perDebt.reduce((a, d) => a + d.endingCents, 0);
      const t = res.totals;
      expect(t.totalPaid.value).toBe(start + t.totalInterest.value + t.totalBackInterest.value + t.totalFees.value - end);
      expect(t.totalCharges.value).toBe(0);
      checked++;
    }
    expect(checked).toBe(100);
  });
});
