import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  detectRecurring,
  findTransfers,
  type DetectAccount,
  type DetectTxn,
  type RecurringSeries,
} from '../src/index.js';

declare const console: { log(...a: unknown[]): void };
const here = dirname(fileURLToPath(import.meta.url));
const truth = JSON.parse(
  new TextDecoder('utf-8').decode(readFileSync(join(resolve(here, '../../../fixtures/statements'), 'truth.json'))),
);
const accounts: DetectAccount[] = truth.accounts.map((a: { id: string; type: string }) => ({ id: a.id, kind: a.type }));
const txns: DetectTxn[] = truth.txns.map((t: DetectTxn) => ({
  id: t.id, accountId: t.accountId, date: t.date, amountCents: t.amountCents,
  merchantKey: t.merchantKey, categoryId: t.categoryId,
}));
const ASOF = truth.anchorDate as string;

function pr(tp: number, found: number, expected: number) {
  return { p: found ? tp / found : 1, r: expected ? tp / expected : 1 };
}

describe('truth: transfers', () => {
  it('precision and recall >= 0.95', () => {
    const found = findTransfers(txns, accounts);
    const key = (o: string, i: string, k: string) => `${o}|${i}|${k}`;
    const exp = new Set(truth.transferPairs.map((p: any) => key(p.fromTxnId, p.toTxnId, p.kind)));
    const tp = found.filter((f) => exp.has(key(f.outTxnId, f.inTxnId, f.kind))).length;
    const { p, r } = pr(tp, found.length, exp.size);
    console.log(`TRANSFERS precision=${p.toFixed(3)} recall=${r.toFixed(3)} (found ${found.length}, truth ${exp.size})`);
    expect(p).toBeGreaterThanOrEqual(0.95);
    expect(r).toBeGreaterThanOrEqual(0.95);
  });
});

describe('truth: recurring', () => {
  const pairs = findTransfers(txns, accounts);
  const series = detectRecurring(txns, { asOf: ASOF, transfers: pairs });
  it('precision and recall >= 0.95 (Jaccard>=0.8 on charge ids, cadence+kind match)', () => {
    const jac = (a: Set<string>, b: Set<string>) => {
      let i = 0;
      for (const x of a) if (b.has(x)) i++;
      return i / (a.size + b.size - i);
    };
    const used = new Set<number>();
    let tp = 0;
    for (const s of series) {
      const ids = new Set(s.charges.map((c) => c.txnId));
      const j = truth.recurring.findIndex((t: any, idx: number) =>
        !used.has(idx) && t.cadence === s.cadence && t.kind === s.kind &&
        jac(ids, new Set(t.charges.map((c: any) => c.txnId))) >= 0.8);
      if (j >= 0) { used.add(j); tp++; }
      else console.log('UNMATCHED series', s.accountId, s.merchantKey, s.cadence, s.kind, s.charges.length);
    }
    const { p, r } = pr(tp, series.length, truth.recurring.length);
    console.log(`RECURRING precision=${p.toFixed(3)} recall=${r.toFixed(3)} (found ${series.length}, truth ${truth.recurring.length})`);
    expect(p).toBeGreaterThanOrEqual(0.95);
    expect(r).toBeGreaterThanOrEqual(0.95);
  });
  it('decoys never become series', () => {
    for (const d of truth.decoys) {
      expect(series.find((s) => s.accountId === d.accountId && s.merchantKey === d.merchantKey)).toBeUndefined();
    }
  });
  it('card-side inflow of debt payments is not a series', () => {
    expect(series.filter((s) => s.kind === 'income').map((s) => s.merchantKey)).toEqual(['halcyon logistics payroll']);
  });
  it('categoryId fallback marks debt_payment without transfers; is deterministic', () => {
    const a = detectRecurring(txns, { asOf: ASOF });
    expect(a.find((s) => s.merchantKey === 'payment to lumen card')?.kind).toBe('debt_payment');
    expect(detectRecurring([...txns].reverse(), { asOf: ASOF, transfers: pairs })).toEqual(series);
  });
});

let n = 0;
const mk = (date: string, amountCents: number, o: Partial<DetectTxn> = {}): DetectTxn => ({
  id: `t${++n}`, accountId: 'a', date, amountCents, merchantKey: 'm', categoryId: 'subscriptions', ...o,
});
const run = (ts: DetectTxn[], asOf = '2027-01-01') => detectRecurring(ts, { asOf });

describe('detectRecurring cadences', () => {
  const cases: [string, string[]][] = [
    ['weekly', ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22']],
    ['biweekly', ['2026-10-02', '2026-10-16', '2026-10-30', '2026-11-13']],
    ['monthly', ['2026-09-31'.replace('31', '30'), '2026-10-30', '2026-11-30']],
    ['quarterly', ['2026-01-15', '2026-04-15', '2026-07-15', '2026-10-15']],
  ];
  for (const [cad, dates] of cases) {
    it(cad, () => {
      const s = run(dates.map((d) => mk(d, -1000)), dates[dates.length - 1]!);
      expect(s).toHaveLength(1);
      expect(s[0]!.cadence).toBe(cad);
      expect(s[0]!.typicalAmountCents).toBe(-1000);
    });
  }
  it('yearly needs only 2 hits; monthly with 2 hits is not enough', () => {
    expect(run([mk('2025-11-14', -5000), mk('2026-11-14', -5000)])[0]?.cadence).toBe('yearly');
    expect(run([mk('2026-10-01', -5000), mk('2026-11-01', -5000)])).toEqual([]);
  });
  it('nextExpectedDate clamps month ends', () => {
    const s = run([mk('2026-10-31', -1), mk('2026-11-30', -1), mk('2026-12-31', -1)].map((t) => ({ ...t, amountCents: -1000 })), '2027-01-05');
    expect(s[0]!.nextExpectedDate).toBe('2027-01-31');
  });
  it('stale series dropped, irregular rejected', () => {
    const old = ['2025-01-05', '2025-02-05', '2025-03-05'].map((d) => mk(d, -1000));
    expect(run(old, '2026-12-01')).toEqual([]);
    expect(run(['2026-01-01', '2026-01-04', '2026-02-20', '2026-02-21'].map((d) => mk(d, -1000)))).toEqual([]);
  });
});

describe('detectRecurring amounts & kinds', () => {
  const monthly = ['2026-09-10', '2026-10-10', '2026-11-10', '2026-12-10'];
  it('±10% drift accepted, >10% outlier ignored', () => {
    const s = run([...monthly.map((d, i) => mk(d, [-10000, -10900, -9500, -10300][i]!)), mk('2026-11-12', -30000)]);
    expect(s).toHaveLength(1);
    expect(s[0]!.charges).toHaveLength(4);
    expect(s[0]!.typicalAmountCents).toBe(-10150);
  });
  it('wildly varying amounts rejected', () => {
    expect(run(monthly.map((d, i) => mk(d, [-1000, -2500, -400, -9000][i]!)))).toEqual([]);
  });
  it('kind mapping', () => {
    const k = (cat: string | null, amt = -1000) => run(monthly.map((d) => mk(d, amt, { categoryId: cat })))[0]!.kind;
    expect(k('subscriptions')).toBe('subscription');
    expect(k('entertainment')).toBe('subscription');
    expect(k(null)).toBe('subscription');
    expect(k('utilities')).toBe('bill');
    expect(k('insurance')).toBe('bill');
    expect(k('rent')).toBe('bill');
    expect(k('phone_internet')).toBe('bill');
    expect(k('income', 100000)).toBe('income');
    expect(k('debt_payment')).toBe('debt_payment');
  });
  it('excludeTxnIds and asOf cut-off', () => {
    const ts = monthly.map((d) => mk(d, -1000));
    expect(detectRecurring(ts, { asOf: '2027-01-01', excludeTxnIds: [ts[0]!.id, ts[1]!.id] })).toEqual([]);
    expect(detectRecurring(ts, { asOf: '2026-11-30' })[0]!.charges).toHaveLength(3);
  });
  it('same id for same account/merchant/cadence', () => {
    const a = run(monthly.map((d) => mk(d, -1000)))[0]!;
    const b = run(monthly.map((d) => mk(d, -1100)))[0]!;
    expect(a.id).toBe(b.id);
    expect(a.confidence).toBeGreaterThan(0);
    expect(a.confidence).toBeLessThanOrEqual(1);
  });
  it('empty input', () => {
    expect(run([])).toEqual([]);
    expect(findTransfers([], [])).toEqual([]);
  });
});

describe('findTransfers', () => {
  const accts: DetectAccount[] = [
    { id: 'chk', kind: 'checking' }, { id: 'sav', kind: 'savings' }, { id: 'cc', kind: 'credit_card' },
  ];
  const T = (id: string, accountId: string, date: string, amountCents: number): DetectTxn =>
    ({ id, accountId, date, amountCents, merchantKey: 'x' });
  it('transfer vs debt_payment, gap bounds, same account', () => {
    const r = findTransfers([
      T('o1', 'chk', '2026-01-01', -500), T('i1', 'sav', '2026-01-03', 500),
      T('o2', 'chk', '2026-02-01', -900), T('i2', 'cc', '2026-02-01', 900),
      T('o3', 'chk', '2026-03-01', -700), T('i3', 'sav', '2026-03-05', 700),
      T('o4', 'chk', '2026-04-01', -300), T('i4', 'chk', '2026-04-01', 300),
    ], accts);
    expect(r.map((p) => [p.outTxnId, p.inTxnId, p.kind, p.dayGap])).toEqual([
      ['o1', 'i1', 'transfer', 2], ['o2', 'i2', 'debt_payment', 0],
    ]);
  });
  it('ties: closest date wins, then stable id order; one pair per txn', () => {
    const r = findTransfers([
      T('o', 'chk', '2026-01-10', -500),
      T('b', 'sav', '2026-01-12', 500), T('a', 'sav', '2026-01-11', 500), T('c', 'sav', '2026-01-11', 500),
    ], accts);
    expect(r).toHaveLength(1);
    expect(r[0]!.inTxnId).toBe('a');
    expect(r[0]!.confidence).toBeLessThan(0.85);
  });
});

describe('detectRecurring price steps (one series through changes)', () => {
  const monthsFrom = (n: number, startYm = 2026, startM = 0) =>
    Array.from({ length: n }, (_, i) => {
      const t = startM + i;
      return `${startYm + Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}-10`;
    });
  const stepped = (plan: [number, number][]) => {
    const total = plan.reduce((s, [c]) => s + c, 0);
    const ds = monthsFrom(total, 2026 - (total > 12 ? 1 : 0), total > 12 ? 12 - (total - 12) : 12 - total);
    const amts = plan.flatMap(([c, a]) => Array<number>(c).fill(a));
    return ds.map((d, i) => mk(d, amts[i]!));
  };
  const check = (plan: [number, number][]) => {
    const ts = stepped(plan);
    const s = detectRecurring(ts, { asOf: ts[ts.length - 1]!.date });
    expect(s).toHaveLength(1);
    expect(s[0]!.charges.map((c) => c.amountCents)).toEqual(ts.map((t) => t.amountCents));
    expect(s[0]!.typicalAmountCents).toBe(plan[plan.length - 1]![1]);
    return s[0]!;
  };
  for (const [name, from, to] of [['+20% rise', -1000, -1200], ['-20% drop', -1000, -800]] as const) {
    for (const [a, b] of [[3, 1], [6, 2], [7, 5], [6, 6]] as const) {
      it(`${name}: ${a} old + ${b} new`, () => { check([[a, from], [b, to]]); });
    }
  }
  it('2-step rise 4/4/4 (+20% each)', () => { check([[4, -1000], [4, -1200], [4, -1440]]); });
  it('2-step rise 4/4/4 (+10% each)', () => { check([[4, -1000], [4, -1100], [4, -1210]]); });
  it('hike is visible: latest > previous by >5% from one series charges[]', () => {
    const s = check([[5, -1000], [1, -1200]]);
    const [prev, latest] = s.charges.slice(-2);
    expect(Math.abs(latest!.amountCents)).toBeGreaterThan(Math.abs(prev!.amountCents) * 1.05);
  });
  it('irregular amounts at weekly cadence are not a series', () => {
    const am = [-450, -900, -380, -1300, -520, -700, -410, -1100];
    const ts = am.map((a, i) => mk(new Date(Date.UTC(2026, 10, 1 + 7 * i)).toISOString().slice(0, 10), a));
    expect(run(ts, '2026-12-27')).toEqual([]);
  });
  it('mid-series outlier is dropped, series continues at prior price', () => {
    const ts = [...monthsFrom(6).map((d) => mk(d, -1000)), mk('2026-03-25', -3000)];
    const s = run(ts, '2026-06-30');
    expect(s).toHaveLength(1);
    expect(s[0]!.charges).toHaveLength(6);
  });
});

describe('detectRecurring edge cases', () => {
  it('biweekly with a +3d holiday shift still detected (10 paychecks)', () => {
    const base = Date.UTC(2026, 0, 2) / 86400000;
    const ds = Array.from({ length: 10 }, (_, i) => base + 14 * i + (i >= 4 && i < 5 ? 3 : 0));
    const ts = ds.map((d) => mk(new Date(d * 86400000).toISOString().slice(0, 10), 200000));
    const s = run(ts, '2026-05-25');
    expect(s).toHaveLength(1);
    expect(s[0]!.cadence).toBe('biweekly');
    expect(s[0]!.charges).toHaveLength(10);
  });
  it('same-merchant dual subscriptions stay two series with distinct ids', () => {
    const ds = ['2026-07-05', '2026-08-05', '2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05'];
    const ts = [...ds.map((d) => mk(d, -699)), ...ds.map((d) => mk(d, -1599))];
    const s = run(ts, '2026-12-10');
    expect(s).toHaveLength(2);
    expect(s.map((x) => x.typicalAmountCents).sort((a, b) => a - b)).toEqual([-1599, -699]);
    expect(s[0]!.id).not.toBe(s[1]!.id);
    expect(s.every((x) => x.charges.length === 6)).toBe(true);
  });
  it('excludeTxnIds is honored for debt_payment outflows in transfer pairs', () => {
    const ds = ['2026-09-10', '2026-10-10', '2026-11-10', '2026-12-10'];
    const out = ds.map((d) => mk(d, -5000, { categoryId: 'debt_payment' }));
    const pairs = out.map((o) => ({ outTxnId: o.id, inTxnId: `in-${o.id}`, kind: 'debt_payment' as const, dayGap: 0, confidence: 1 }));
    const kept = detectRecurring(out, { asOf: '2026-12-15', transfers: pairs as never });
    expect(kept[0]?.kind).toBe('debt_payment');
    expect(detectRecurring(out, { asOf: '2026-12-15', transfers: pairs as never, excludeTxnIds: out.map((o) => o.id) })).toEqual([]);
  });
  it('transfer-category outflows are not series even without transfer pairs', () => {
    const ds = ['2026-09-10', '2026-10-10', '2026-11-10', '2026-12-10'];
    expect(run(ds.map((d) => mk(d, -5000, { categoryId: 'transfer' })), '2026-12-15')).toEqual([]);
  });
  it('nextExpectedDate does not drift after a short month (31st schedule)', () => {
    const ts = ['2026-12-31', '2027-01-31', '2027-02-28'].map((d) => mk(d, -1000));
    expect(run(ts, '2027-03-02')[0]!.nextExpectedDate).toBe('2027-03-31');
  });
  it('categoryId is the most common among charges', () => {
    const ds = ['2026-09-10', '2026-10-10', '2026-11-10', '2026-12-10'];
    const ts = ds.map((d, i) => mk(d, -1000, { categoryId: i === 0 ? 'entertainment' : 'utilities' }));
    expect(run(ts, '2026-12-15')[0]!.categoryId).toBe('utilities');
  });
});
