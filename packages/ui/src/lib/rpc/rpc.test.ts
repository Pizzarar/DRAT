import { describe, expect, it } from 'vitest';
import { MONTHS, THIS_MONTH, TODAY } from '../fixtures/data';
import { createMockRpc } from './mock';
import { addMonths, checkOf, refKey } from './resolved';
import type { RpcClient } from './client';
import type { Resolved, SourceRef } from '@clearpath/contract';

/** Walk every Resolved reachable from a response (incl. math.inputs). */
function walk(x: unknown, visit: (r: Resolved<unknown>) => void, seen = new Set<object>()) {
  if (!x || typeof x !== 'object' || seen.has(x)) return;
  seen.add(x);
  if (Array.isArray(x)) return x.forEach((v) => walk(v, visit, seen));
  const o = x as Record<string, unknown>;
  if ('value' in o && 'source' in o && typeof o.source === 'string') {
    visit(o as unknown as Resolved<unknown>);
    walk(o.math && (o.math as { inputs: unknown }).inputs, visit, seen);
    return;
  }
  Object.values(o).forEach((v) => walk(v, visit, seen));
}
const all = (x: unknown) => {
  const out: Resolved<unknown>[] = [];
  walk(x, (r) => out.push(r));
  return out;
};

async function everything(c: RpcClient) {
  return [
    await c.getHome(),
    await c.getSpending(),
    await c.getDebtPlan({ goal: 'least-interest' }),
    await c.getDebtPlan({ goal: 'free-cash-soonest', extraPaymentCents: 10000, payFirstDebtId: 'summit' }),
    await c.getGoals(),
    await c.getAccounts(),
    await c.getCards(),
  ];
}

describe('Resolved invariants', () => {
  it('derived has math; statement/user has from[]; ranges only where uncertain', async () => {
    const rs = all(await everything(createMockRpc()));
    expect(rs.length).toBeGreaterThan(500);
    for (const r of rs) {
      if (r.source === 'derived') expect(r.math, String(r.label)).toBeTruthy();
      if (r.source === 'statement' || r.source === 'user') expect(r.from?.length).toBeGreaterThan(0);
    }
    expect(rs.some((r) => r.source === 'assumed' && r.range)).toBe(true);
    const kinds = new Set(rs.flatMap((r) => r.from?.map((f) => f.kind) ?? []));
    for (const k of kinds) expect(['statement', 'txn', 'balance', 'account', 'override', 'fact']).toContain(k);
  });

  it('math arithmetic adds up for sampled sums', async () => {
    const c = createMockRpc();
    const sp = await c.getSpending();
    const t = sp.spendByCategory.total;
    expect(t.value).toBe(t.math!.inputs.reduce((a, i) => a + (i.value as number), 0));
    for (const cat of sp.spendByCategory.categories) {
      expect(cat.total.value).toBe(cat.total.math!.inputs.reduce((a, i) => a + (i.value as number), 0));
    }
    const plan = await c.getDebtPlan({ goal: 'least-interest' });
    for (const d of plan.debts) {
      for (const row of d.rows) {
        const [prev, interest, payment] = row.balance.math!.inputs as Resolved<number>[];
        expect(row.balance.value).toBe(prev.value + interest.value - payment.value);
      }
      expect(d.rows[d.rows.length - 1].balance.value).toBe(0);
    }
  });

  it('every fixture ref resolves via sources.describe', async () => {
    const c = createMockRpc();
    const refs = new Map<string, SourceRef>();
    for (const r of all(await everything(c))) for (const f of r.from ?? []) refs.set(refKey(f), f);
    expect(refs.size).toBeGreaterThan(20);
    const d = await c.sources.describe({ refs: [...refs.values()] });
    for (const k of refs.keys()) {
      expect(d[k], k).toBeTruthy();
      expect(d[k]).not.toMatch(/\(missing\)/);
    }
  });

  it('unknown refs describe as "<kind> (missing)" without throwing', async () => {
    const c = createMockRpc();
    const d = await c.sources.describe({
      refs: [
        { kind: 'txn', id: 'nope' },
        { kind: 'statement', id: 'nope' },
        { kind: 'account', id: 'nope' },
      ],
    });
    expect(d['txn:nope']).toBe('txn (missing)');
    expect(d['statement:nope']).toBe('statement (missing)');
    expect(d['account:nope']).toBe('account (missing)');
  });
});

describe('client reads', () => {
  it('home, goals, cards, vault', async () => {
    const c = createMockRpc();
    const h = await c.getHome();
    expect(h.payHere.length).toBe(4);
    expect(h.queue.map((q) => q.kind)).toEqual(['still-using-card', 'promo-ending', 'confirm-assumption']);
    const g = await c.getGoals();
    expect(g.goals).toHaveLength(2);
    expect(g.goals[0].projectedDate.range).toBeTruthy();
    const cards = await c.getCards();
    expect(cards).toHaveLength(4);
    expect(cards.filter((x) => x.maybeUnused).map((x) => x.id)).toEqual(['atlas']);
    const hearth = cards.find((x) => x.id === 'hearth')!;
    expect(hearth.promo!.endsOn.value).toBe('2027-03-06');
    const k = await c.createVault('correct horse');
    expect(k.recoveryKey).toMatch(/^[A-Z]+-\d\d(-[A-Z]+-\d\d){3}$/);
    expect((await c.unlock('correct horse')).ok).toBe(true);
    expect((await c.unlock('wrong')).ok).toBe(false);
  });
});

describe('spending fixtures', () => {
  it('excludes transfers/inflows, nets refunds, has uncategorized bucket', async () => {
    const c = createMockRpc();
    const sp = await c.getSpending();
    const shop = sp.spendByCategory.categories.find((x) => x.categoryId === 'shopping')!;
    expect(shop.total.value).toBe(8999 - 3499); // refund netted
    expect(sp.spendByCategory.categories.some((x) => x.categoryId === 'income')).toBe(false);
    expect(sp.spendByCategory.uncategorized.total.value).toBeGreaterThan(0);
    // total contains no transfer/payroll amounts
    const txns = await c.getTransactions(THIS_MONTH);
    const transfers = txns.filter((t) => t.isTransfer);
    expect(transfers.length).toBeGreaterThan(0);
    const expected = txns
      .filter((t) => !t.isTransfer && t.categoryId !== 'income')
      .reduce((a, t) => a - t.amountCents, 0);
    expect(sp.spendByCategory.total.value).toBe(expected);
    expect(sp.monthlySeries.map((m) => m.month)).toEqual(MONTHS);
    expect(sp.topMerchants).toHaveLength(5);
    expect(sp.topMerchants[0].merchant).toBe('Maple Court Rentals');
  });

  it('overspend flag carries this month, median, 3 prior months', async () => {
    const sp = await createMockRpc().getSpending();
    const f = sp.overspendFlags.find((x) => x.categoryId === 'dining')!;
    expect(f).toBeTruthy();
    expect(f.priorMonths).toHaveLength(3);
    expect(f.overBy.math!.inputs.slice(0, 5)).toEqual([f.thisMonth, f.median, ...f.priorMonths]);
    expect(f.overBy.value).toBe(f.thisMonth.value - f.median.value);
    expect(f.thisMonth.value).toBeGreaterThan(1.25 * f.median.value);
  });

  it('subscription review: price hike, missed charge, annual cost', async () => {
    const sp = await createMockRpc().getSpending();
    const by = Object.fromEntries(sp.reviewSubscriptions.map((s) => [s.merchant, s]));
    expect(by['StreamFlix'].flags).toEqual(['price-hike']);
    expect(by['StreamFlix'].priceIncreasePct!.value).toBe(16.1);
    expect(by['FitHub Gym'].flags).toEqual(['missed-charge']);
    expect(by['FitHub Gym'].overdueSince!.value < TODAY).toBe(true);
    expect(by['CloudNotes'].flags).toEqual([]);
    expect(by['ShieldVPN'].cadence).toBe('yearly');
    expect(by['MusicBox'].annualCost.value).toBe(1099 * 12);
    expect(sp.reviewSubscriptions).toHaveLength(6);
  });
});

describe('debt plan what-ifs', () => {
  it('promo cliff avoided by least-interest, hit by free-cash-soonest', async () => {
    const c = createMockRpc();
    const li = await c.getDebtPlan({ goal: 'least-interest' });
    const fc = await c.getDebtPlan({ goal: 'free-cash-soonest' });
    expect(li.promoCliff!.hit).toBe(false);
    expect(fc.promoCliff!.hit).toBe(true);
    expect(fc.totalInterest.value).toBeGreaterThan(li.totalInterest.value);
  });

  it('extra payment + payFirst recompute with inputs in the math', async () => {
    const c = createMockRpc();
    const base = await c.getDebtPlan({ goal: 'least-interest' });
    const more = await c.getDebtPlan({ goal: 'least-interest', extraPaymentCents: 20000 });
    expect(more.totalInterest.value).toBeLessThan(base.totalInterest.value);
    expect(more.payoffDate.value <= base.payoffDate.value).toBe(true);
    expect(more.extraBudget.value).toBe(base.extraBudget.value + 20000);
    expect(more.extraBudget.math!.inputs.map((i) => i.label)).toContain('Extra payment (what-if)');
    const first = await c.getDebtPlan({ goal: 'least-interest', payFirstDebtId: 'summit' });
    expect(first.debts.find((d) => d.debtId === 'summit')!.order).toBe(1);
    expect(first.promoCliff).toBeTruthy();
    const pay = first.debts.find((d) => d.debtId === 'summit')!.rows[0].payment;
    expect(pay.math!.inputs.some((i) => i.from?.[0].kind === 'override')).toBe(true);
  });
});

describe('mutations', () => {
  it('importStatements accepts File objects and adds a queue card', async () => {
    const c = createMockRpc();
    const f = new File(['x'], 'nov-statement.pdf');
    const res = await c.importStatements([f, { name: 'dec.csv' }]);
    expect(res.files).toBe(2);
    expect(res.newQueueCards).toHaveLength(1);
    const h = await c.getHome();
    expect(h.queue.some((q) => q.id === res.newQueueCards[0].id)).toBe(true);
    expect(res.transactions).toBe(20 + ('nov-statement.pdf'.length % 7) * 3 + 20 + ('dec.csv'.length % 7) * 3);
  });

  it('resolveQueueCard: card gone, maybeUnused updated, override ref', async () => {
    for (const [action, status] of [['still-using', 'active'], ['not-using', 'unused']] as const) {
      const c = createMockRpc();
      await c.resolveQueueCard('q-atlas', action);
      expect((await c.getHome()).queue.some((q) => q.id === 'q-atlas')).toBe(false);
      const atlas = (await c.getCards()).find((x) => x.id === 'atlas')!;
      expect(atlas.maybeUnused).toBe(false);
      expect(atlas.status).toBe(status);
      expect(atlas.usage!.from![0].kind).toBe('override');
    }
    const c = createMockRpc();
    await c.resolveQueueCard('q-extra', 'dismiss');
    expect((await c.getHome()).queue).toHaveLength(2);
  });

  it('setTxnCategory moves one txn and rollups follow (override ref)', async () => {
    const c = createMockRpc();
    const before = await c.getSpending();
    const t = (await c.getTransactions(THIS_MONTH)).find((x) => x.categoryId === null && !x.isTransfer)!;
    await c.setTxnCategory(t.id, 'shopping');
    const after = await c.getSpending();
    expect(after.spendByCategory.uncategorized.total.value).toBe(before.spendByCategory.uncategorized.total.value - -t.amountCents);
    const shop = (s: typeof after) => s.spendByCategory.categories.find((x) => x.categoryId === 'shopping')!.total.value;
    expect(shop(after)).toBe(shop(before) + -t.amountCents);
    expect(after.spendByCategory.total.value).toBe(before.spendByCategory.total.value);
    const moved = (await c.getTransactions()).find((x) => x.id === t.id)!;
    expect(moved.category!.from![0].kind).toBe('override');
  });

  it('setCategoryRule re-categorizes all of a merchant', async () => {
    const c = createMockRpc();
    await c.setCategoryRule({ merchant: 'ACME*4471 MISC', categoryId: 'shopping' });
    const txns = (await c.getTransactions()).filter((t) => t.merchant === 'ACME*4471 MISC');
    expect(txns.length).toBe(3);
    expect(txns.every((t) => t.categoryId === 'shopping')).toBe(true);
    const sp = await c.getSpending();
    expect(sp.spendByCategory.uncategorized.total.value).toBe(0);
  });

  it('updateGoal recomputes numbers with fact refs', async () => {
    const c = createMockRpc();
    const before = (await c.getGoals()).goals.find((g) => g.id === 'trip')!;
    const res = await c.updateGoal('trip', { targetCents: 400_000, monthlyCents: 50_000, targetDate: '2027-12-01' });
    const g = res.goals.find((x) => x.id === 'trip')!;
    expect(g.target.value).toBe(400_000);
    expect(g.target.from![0].kind).toBe('fact');
    expect(g.monthlyContribution.from![0].kind).toBe('fact');
    expect(g.targetDate.from![0].kind).toBe('fact');
    expect(g.monthlyNeeded.value).toBe(Math.ceil((400_000 - 95_000) / 12));
    expect(g.monthlyNeeded.value).not.toBe(before.monthlyNeeded.value);
    expect(g.projectedDate.value).toBe('2027-07-06'); // ceil(305000/50000) = 7 months
    expect(g.projectedDate.range).toBeUndefined();
    expect(res.totalSaved.value).toBe(840_000 + 95_000);
  });

  it('setCardFact sets user source + fact refs and recomputes debt plan and home on next read', async () => {
    const c = createMockRpc();
    const cardsBefore = await c.getCards();
    const ridgeBefore = cardsBefore.find((x) => x.id === 'ridge')!;
    expect(ridgeBefore.apr.source).toBe('assumed');
    expect(ridgeBefore.apr.range).toEqual({ lo: 1599, hi: 2299 });

    const planBefore = await c.getDebtPlan({ goal: 'least-interest' });

    // Update Ridge APR and minimum payment
    await c.setCardFact('ridge', { aprBps: 2799, minPaymentCents: 4_000 });
    const cardsAfter = await c.getCards();
    const ridgeAfter = cardsAfter.find((x) => x.id === 'ridge')!;
    expect(ridgeAfter.apr.value).toBe(2799);
    expect(ridgeAfter.apr.source).toBe('user');
    expect(ridgeAfter.apr.range).toBeUndefined();
    expect(ridgeAfter.apr.from?.[0].kind).toBe('fact');
    expect(ridgeAfter.minPayment.value).toBe(4_000);
    expect(ridgeAfter.minPayment.source).toBe('user');
    expect(ridgeAfter.minPayment.from?.[0].kind).toBe('fact');

    // Provenance resolves cleanly via sources.describe
    const described = await c.sources.describe({
      refs: [ridgeAfter.apr.from![0], ridgeAfter.minPayment.from![0]],
    });
    for (const val of Object.values(described)) {
      expect(val).toMatch(/^You entered:/);
      expect(val).not.toMatch(/missing/);
    }

    // Recomputes plan + home on next read
    const planAfter = await c.getDebtPlan({ goal: 'least-interest' });
    expect(planAfter.totalInterest.value).not.toBe(planBefore.totalInterest.value);
    // With 27.99% APR, Ridge outranks Summit (21.99%) right behind promo card Hearth
    expect(planAfter.debts.find((d) => d.debtId === 'ridge')!.order).toBe(2);

    const homeAfter = await c.getHome();
    expect(homeAfter.payHere.find((p) => p.debtId === 'ridge')!.amount.value).toBe(4_000);

    // Update Hearth promoEndsOn earlier so promo cliff flips to hit
    await c.setCardFact('hearth', { promoEndsOn: '2027-01-06' });
    const hearthAfter = (await c.getCards()).find((x) => x.id === 'hearth')!;
    expect(hearthAfter.promo!.endsOn.value).toBe('2027-01-06');
    expect(hearthAfter.promo!.endsOn.source).toBe('user');
    expect(hearthAfter.promo!.endsOn.from?.[0].kind).toBe('fact');
    const cliffPlan = await c.getDebtPlan({ goal: 'least-interest' });
    expect(cliffPlan.promoCliff!.endsOn.value).toBe('2027-01-06');
    expect(cliffPlan.promoCliff!.hit).toBe(true);
  });

  it('setExtraBudgetFact replaces assumed extra budget with user fact and clears q-extra queue card', async () => {
    const c = createMockRpc();
    expect((await c.getHome()).queue.some((q) => q.id === 'q-extra')).toBe(true);
    await c.setExtraBudgetFact(45_000);
    const home = await c.getHome();
    expect(home.queue.some((q) => q.id === 'q-extra')).toBe(false);
    const plan = await c.getDebtPlan({ goal: 'least-interest' });
    expect(plan.extraBudget.value).toBe(45_000);
    expect(plan.extraBudget.source).toBe('user');
    expect(plan.extraBudget.from?.[0].kind).toBe('fact');
  });
});

describe('isolation + dates', () => {
  it('ref registry is per instance', async () => {
    const a = createMockRpc();
    const b = createMockRpc();
    const t = (await a.getTransactions(THIS_MONTH)).find((x) => x.categoryId === null && !x.isTransfer)!;
    await a.setTxnCategory(t.id, 'shopping');
    const ref = (await a.getTransactions()).find((x) => x.id === t.id)!.category!.from![0];
    expect(ref.kind).toBe('override');
    const da = await a.sources.describe({ refs: [ref] });
    const db = await b.sources.describe({ refs: [ref] });
    expect(da[refKey(ref)]).not.toMatch(/missing/);
    expect(db[refKey(ref)]).toBe('override (missing)');
  });

  it('addMonths clamps end of month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonths('2026-12-06', 3)).toBe('2027-03-06');
  });

  it('getAccounts returns copies', async () => {
    const c = createMockRpc();
    (await c.getAccounts())[0].name = 'tampered';
    expect((await c.getAccounts())[0].name).toBe('Everyday Checking');
  });
});

describe('math reconciliation', () => {
  async function responses(c: RpcClient) {
    const out: unknown[] = [await everything(c)];
    for (const req of [
      { goal: 'least-interest', extraPaymentCents: 5_000 },
      { goal: 'free-cash-soonest', extraPaymentCents: 55_000 },
      { goal: 'least-interest', payFirstDebtId: 'car' },
      { goal: 'free-cash-soonest', payFirstDebtId: 'hearth', extraPaymentCents: 12_345 },
      { goal: 'least-interest', extraPaymentCents: 250_000 },
    ] as const) {
      out.push(await c.getDebtPlan(req));
    }
    // goals both ways
    out.push(await c.updateGoal('trip', { targetCents: 900_000, monthlyCents: 15_000, targetDate: '2028-01-31' }));
    out.push(await c.updateGoal('trip', { targetCents: 100_000, monthlyCents: 90_000, targetDate: '2027-02-01' }));
    out.push(await c.updateGoal('emergency', { monthlyCents: 0 }));
    await c.setTxnCategory((await c.getTransactions(THIS_MONTH))[0].id, 'dining');
    await c.setCategoryRule({ merchant: 'Greenfield Market', categoryId: 'dining' });
    await c.setCardFact('ridge', { aprBps: 2350, minPaymentCents: 3_200 });
    out.push(await c.getSpending(), await c.getHome(), await c.getDebtPlan({ goal: 'least-interest' }));
    return out;
  }

  it('every checkable derived value equals its formula over its inputs', async () => {
    const rs = all(await responses(createMockRpc()));
    let checked = 0;
    const unchecked = new Set<string>();
    for (const r of rs) {
      if (r.source !== 'derived') continue;
      const chk = checkOf(r);
      if (!chk) {
        unchecked.add(r.math!.formula);
        continue;
      }
      checked++;
      expect(chk(r.math!.inputs), `${r.label}: ${r.math!.formula}`).toEqual(r.value);
    }
    expect(checked).toBeGreaterThan(1000);
    expect([...unchecked]).toEqual([]); // every derived value has a machine check
  });

  it('every debt schedule row (payment, interest, balance) is checkable and reconciles', async () => {
    const c = createMockRpc();
    const plans = [
      await c.getDebtPlan({ goal: 'least-interest' }),
      await c.getDebtPlan({ goal: 'free-cash-soonest' }),
      await c.getDebtPlan({ goal: 'least-interest', payFirstDebtId: 'summit', extraPaymentCents: 20_000 }),
      await c.getDebtPlan({ goal: 'free-cash-soonest', payFirstDebtId: 'ridge', extraPaymentCents: 90_000 }),
    ];
    let rows = 0;
    for (const p of plans) {
      for (const d of p.debts) {
        for (const row of d.rows) {
          rows++;
          for (const x of [row.payment, row.interest, row.balance]) {
            expect(x.source).toBe('derived');
            expect(checkOf(x), x.label).toBeTruthy();
            expect(checkOf(x)!(x.math!.inputs), x.label).toEqual(x.value);
          }
        }
      }
    }
    expect(rows).toBeGreaterThan(150);
  });

  it('rollover, capped-final and minimum-only rows describe what happened', async () => {
    const c = createMockRpc();
    const p = await c.getDebtPlan({ goal: 'least-interest' });
    const rowsOf = (id: string) => p.debts.find((d) => d.debtId === id)!.rows;
    const labelsOf = (x: Resolved<unknown>) => x.math!.inputs.map((i) => i.label);
    // minimum-only: no extra budget input
    const minOnly = rowsOf('car').find((r) => r.payment.math!.formula === 'scheduled minimum payment')!;
    expect(minOnly.payment.math!.inputs.every((i) => !/extra/i.test(i.label ?? ''))).toBe(true);
    expect(minOnly.payment.value).toBe(42_500);
    // capped final payment: previous balance + interest
    const hearth = rowsOf('hearth');
    const fin = hearth[hearth.length - 1];
    expect(fin.payment.math!.formula).toMatch(/final payment/);
    expect(fin.payment.value).toBe(fin.balance.math!.inputs[0].value as number + (fin.interest.value as number));
    expect(fin.balance.value).toBe(0);
    // rollover: some payment > min + original extra only possible via freed minimums; the extra's inputs show the budget math
    const extras = p.debts.flatMap((d) => d.rows).filter((r) => r.payment.math!.formula === 'minimum payment + extra');
    expect(extras.length).toBeGreaterThan(0);
    for (const r of extras) {
      const ex = r.payment.math!.inputs[1];
      expect(labelsOf(ex)[0]).toBe('Monthly debt budget');
      expect(labelsOf(ex)[1]).toMatch(/^Minimums paid/);
    }
  });
});
