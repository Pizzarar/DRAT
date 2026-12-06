# @clearpath/insights

Pure-TS spend insights for Clearpath. No I/O, no network, no LLM, no runtime deps. Integer cents; `amountCents` is signed (negative = outflow).

- `spendByCategory`, `monthlySeries`, `topMerchants` (rollups; transfers and inflows excluded, refunds net, null category -> `uncategorized`)
- `overspendFlags(txns, month, caps?)`: this month > 1.25 x median of prior 3 full months AND delta >= $25, or over a user cap
- `detectRecurring(toDetectTxns(txns), {asOf, excludeTxnIds})` (from @clearpath/importer; use `toDetectTxns`/`transferTxnIds` from the adapter) and `reviewSubscriptions(series, today)` (price hike >5% and >= $1, missed charge past cadence + grace, annual cost)
- Every number is `Resolved<T>` (`source`, `from[]`, `math`, `label`): see `src/resolved.ts`. Local mirrors of Core/@import contracts are swapped for imports in follow-up `SI-ADAPT`.

```
npm ci
npm test
npm run typecheck
npm run demo     # text report over a seeded synthetic 6-month ledger
```
