import type { DetectTxn } from '@clearpath/importer';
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
