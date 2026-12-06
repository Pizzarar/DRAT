import type { DetectTxn, RecurringSeries } from '@clearpath/importer';
import type { InsightTxn } from './types';

/** Map insights txns to @import detector input. merchantKey = trimmed lowercase display name. */
export function toDetectTxns(txns: readonly InsightTxn[]): DetectTxn[] {
  return txns.map((t) => ({
    id: t.id,
    accountId: t.accountId,
    date: t.date,
    amountCents: t.amountCents,
    merchantKey: t.merchant.trim().toLowerCase(),
    categoryId: t.categoryId,
  }));
}

/** Ids of txns flagged isTransfer, for DetectOptions.excludeTxnIds. */
export function transferTxnIds(txns: readonly InsightTxn[]): Set<string> {
  return new Set(txns.filter((t) => t.isTransfer).map((t) => t.id));
}

/** Copies of `series` whose `merchant` is the display name of the latest charge's txn (fallback: the series' own). */
export function withDisplayMerchants(series: readonly RecurringSeries[], txns: readonly InsightTxn[]): RecurringSeries[] {
  const byId = new Map(txns.map((t) => [t.id, t.merchant]));
  return series.map((s) => {
    const last = s.charges[s.charges.length - 1];
    return { ...s, merchant: (last && byId.get(last.txnId)) ?? s.merchant };
  });
}
