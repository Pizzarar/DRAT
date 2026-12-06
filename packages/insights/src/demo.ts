import { detectRecurring } from '@clearpath/importer';
import { toDetectTxns, transferTxnIds, withDisplayMerchants } from './adapt';
import { overspendFlags } from './flags';
import { buildFixtureLedger, FIXTURE_MONTH, FIXTURE_MONTHS, FIXTURE_TODAY } from './fixtures';
import type { Resolved } from '@clearpath/contract';
import { monthlySeries, spendByCategory, topMerchants } from './rollups';
import { reviewSubscriptions } from './subscriptions';

declare const console: { log(...data: unknown[]): void };

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;
const pad = (s: string, n: number) => s.padEnd(n);
const show = (r: Resolved<number>) => `${usd(r.value)} [${r.source}]`;

const txns = buildFixtureLedger();
const caps = [{ categoryId: 'groceries', capCents: 40000, factId: 'fact-cap-groceries' }];
const out: string[] = [];
const h = (t: string) => out.push('', `== ${t} ==`);

h(`Spend by category, ${FIXTURE_MONTH}`);
const m = spendByCategory(txns, FIXTURE_MONTH);
for (const c of m.categories) out.push(`${pad(c.categoryId, 16)}${usd(c.total.value).padStart(10)}`);
out.push(`${pad('TOTAL', 16)}${usd(m.total.value).padStart(10)}  [${m.total.source}: ${m.total.math!.formula}]`);

h('Monthly spend');
for (const s of monthlySeries(txns, FIXTURE_MONTHS)) out.push(`${s.month}  ${usd(s.total.value).padStart(10)}`);

h(`Top merchants, ${FIXTURE_MONTH}`);
for (const t of topMerchants(txns, { from: `${FIXTURE_MONTH}-01`, to: `${FIXTURE_MONTH}-30` }, 5)) {
  out.push(`${pad(t.merchant, 20)}${usd(t.total.value).padStart(10)}`);
}

h(`Overspend flags, ${FIXTURE_MONTH} (cap: groceries $400.00)`);
const flags = overspendFlags(txns, FIXTURE_MONTH, caps);
if (!flags.length) out.push('(none)');
for (const f of flags) {
  out.push(`${f.categoryId}: ${f.reasons.join(' + ')}`);
  out.push(`  this month: ${show(f.thisMonth)}`);
  if (f.median) {
    out.push(`  median of prior 3: ${show(f.median)}  (${f.priorMonths!.map((p) => `${p.month} ${usd(p.total.value)}`).join(', ')})`);
    out.push(`  delta: ${show(f.delta!)}  = ${f.delta!.math!.formula}; rule: > 1.25x median and >= $25`);
  }
  if (f.cap) out.push(`  cap: ${show(f.cap)} -> over by ${usd(f.overCap!.value)}`);
}

h(`Subscriptions review (today ${FIXTURE_TODAY})`);
for (const r of reviewSubscriptions(withDisplayMerchants(detectRecurring(toDetectTxns(txns), { asOf: FIXTURE_TODAY, excludeTxnIds: transferTxnIds(txns) }), txns), FIXTURE_TODAY)) {
  const bits = [`${pad(r.merchant, 20)}${pad(r.cadence, 10)}latest ${usd(r.latest.value).padStart(8)}  annual ${show(r.annualCost)}`];
  if (r.priceHike) bits.push(`  PRICE HIKE +${usd(r.priceHike.delta.value)}${r.priceHike.pctBp ? ` (${(r.priceHike.pctBp.value / 100).toFixed(1)}%)` : ''}`);
  if (r.missed) bits.push(`  MISSED: expected ${r.missed.nextExpected.value}, ${r.missed.daysLate.value} days late`);
  out.push(bits.join(''));
}
console.log(out.join('\n').trimStart());
