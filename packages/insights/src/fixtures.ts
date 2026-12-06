import { byDateId } from './compare';
import type { InsightTxn } from './types';

export const FIXTURE_TODAY = '2026-12-06';
export const FIXTURE_MONTH = '2026-11';
export const FIXTURE_MONTHS = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];

/** mulberry32: tiny seeded PRNG so the ledger is identical every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic synthetic ledger: 6 months (Jun-Nov 2026) plus a prior-year annual charge. Contains:
 * a price hike (Streamy, Nov), a missed monthly charge (CloudBox stops after Oct), a yearly sub (PrimeShip),
 * a biweekly series (Acme Payroll inflow), a quarterly series (SafeHome Insurance), monthly transfers,
 * a refund (ShopMart, Nov), and an overspend month (dining, Nov).
 */
export function buildFixtureLedger(seed = 42): InsightTxn[] {
  const r = rng(seed);
  const out: InsightTxn[] = [];
  let n = 0;
  const add = (date: string, amountCents: number, merchant: string, categoryId: string | null, isTransfer = false, accountId = 'chk') =>
    out.push({ id: `fx${String(++n).padStart(4, '0')}`, date, amountCents, accountId, merchant, categoryId, isTransfer });
  const noisy = (base: number, spread: number) => Math.round((base + (r() * 2 - 1) * spread) / 100) * 100;
  const day = (m: string, d: number) => `${m}-${String(d).padStart(2, '0')}`;

  add('2025-09-14', -13900, 'PrimeShip', 'shopping');
  for (const m of FIXTURE_MONTHS) {
    add(day(m, 1), -150000, 'Oak Street Rent', 'housing');
    add(day(m, 3), -9500, 'City Power', 'utilities');
    add(day(m, 5), m < '2026-11' ? -1299 : -1399, 'Streamy', 'subscriptions'); // price hike in Nov
    if (m <= '2026-10') add(day(m, 8), -999, 'CloudBox', 'subscriptions'); // missed after Oct (still inside @import's staleness window at FIXTURE_TODAY)
    add(day(m, 10), -20000, 'To Savings', null, true);
    add(day(m, 10), 20000, 'From Checking', null, true, 'sav');
    for (const d of [4, 11, 18, 25]) add(day(m, d), -noisy(11000, 3000), 'Grocery Mart', 'groceries');
    for (const d of [7, 14, 21]) add(day(m, d), -noisy(6000, 1500), 'Corner Bistro', 'dining');
    add(day(m, 16), -noisy(4000, 1500), 'Gas & Go', 'transport');
  }
  add('2026-09-14', -13900, 'PrimeShip', 'shopping');
  for (const d of ['2026-01-20', '2026-04-20', '2026-07-20', '2026-10-20']) add(d, -42000, 'SafeHome Insurance', 'insurance');
  for (let d = Date.UTC(2026, 5, 5); d <= Date.UTC(2026, 10, 30); d += 14 * 86_400_000) {
    add(new Date(d).toISOString().slice(0, 10), 260000, 'Acme Payroll', null);
  }
  add('2026-11-12', -28000, 'Chez Fancy', 'dining'); // overspend month
  add('2026-11-26', -22000, 'Chez Fancy', 'dining');
  add('2026-11-08', -15000, 'ShopMart', 'shopping');
  add('2026-11-15', 6000, 'ShopMart', 'shopping'); // refund
  add('2026-11-20', -3400, 'Mystery Vendor', null);
  return out.sort(byDateId);
}
