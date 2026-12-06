import { describe, expect, it } from 'vitest';
import { cmp } from '../src/compare';
import { addCalendarMonths } from '../src/dates';
import { overspendFlags } from '../src/flags';
import type { RecurringSeries } from '../src/recurring-contract';
import { spendByCategory } from '../src/rollups';
import { reviewSubscriptions } from '../src/subscriptions';
import { tx } from './helpers';

const mk = (amounts: number[]): RecurringSeries => ({
  id: 's', merchant: 'Svc', merchantKey: 'svc', accountId: 'chk', cadence: 'monthly', kind: 'subscription', categoryId: null,
  charges: amounts.map((a, i) => ({ txnId: `c${i}`, date: `2026-0${i + 1}-05`, amountCents: -a })),
  typicalAmountCents: -(amounts[amounts.length - 1] as number), nextExpectedDate: '2026-12-05', confidence: 0.8,
});
const hike = (prev: number, now: number) => reviewSubscriptions([mk([prev, now])], '2026-02-06')[0]!.priceHike;

describe('price hike boundaries', () => {
  it('exactly 5% is not a hike; just over 5% (and >= $1) is', () => {
    expect(hike(10000, 10500)).toBeUndefined();
    expect(hike(10000, 10501)).toBeDefined();
  });
  it('under $1 is not a hike even when >5%; exactly $1 (and >5%) is', () => {
    expect(hike(1000, 1099)).toBeUndefined(); // 9.9% but $0.99
    expect(hike(1000, 1100)).toBeDefined(); // exactly $1.00 (>= $1 inclusive per spec)
  });
  it('previous charge $0 (trial): flags on the $1 rule, no percentage, no Infinity', () => {
    const h = hike(0, 999)!;
    expect(h.delta.value).toBe(999);
    expect(h.pctBp).toBeUndefined();
    expect(hike(0, 99)).toBeUndefined();
    expect(JSON.stringify(reviewSubscriptions([mk([0, 999])], '2026-02-06'))).not.toMatch(/Infinity|null/);
  });
});

describe('cap boundary', () => {
  it('thisMonth === cap is not flagged; one cent over is', () => {
    const caps = [{ categoryId: 'food', capCents: 10000, factId: 'f' }];
    expect(overspendFlags([tx('2026-11-02', -10000, 'M', 'food')], '2026-11', caps)).toEqual([]);
    expect(overspendFlags([tx('2026-11-02', -10001, 'M', 'food')], '2026-11', caps)).toHaveLength(1);
  });
});

describe('calendar month clamping', () => {
  it('clamps to month end, including leap years', () => {
    expect(addCalendarMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addCalendarMonths('2023-01-31', 1)).toBe('2023-02-28');
    expect(addCalendarMonths('2024-02-29', 12)).toBe('2025-02-28');
    expect(addCalendarMonths('2026-11-30', 3)).toBe('2027-02-28');
  });
});

describe('refund larger than the month spend', () => {
  it('documented behaviour: net <= 0 drops the category (spendByCategory only lists net spend)', () => {
    const r = spendByCategory([tx('2026-11-01', -5000, 'S', 'shop'), tx('2026-11-09', 9000, 'S', 'shop'), tx('2026-11-02', -700, 'F', 'food')], '2026-11');
    expect(r.categories.map((c) => c.categoryId)).toEqual(['food']);
    expect(r.total.value).toBe(700);
  });
});

describe('cmp', () => {
  it('is a proper three-way compare', () => {
    expect([cmp('a', 'b'), cmp('b', 'a'), cmp('a', 'a')]).toEqual([-1, 1, 0]);
  });
});
