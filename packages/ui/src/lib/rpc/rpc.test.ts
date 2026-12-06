import { describe, expect, it } from 'vitest';
import { MONTHS, THIS_MONTH, TODAY } from '../fixtures/data';
import { createMockRpc } from './mock';
import { refKey } from './resolved';
import type { RpcClient } from './client';
import type { Resolved, SourceRef } from './types';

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
    const pay = first.debts[0].rows[0].payment;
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
});
