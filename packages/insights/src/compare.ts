import type { InsightTxn } from './types';

/** Proper three-way string compare (code-unit order, deterministic, returns 0 on equal). */
export const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Order txns by date, then id. */
export const byDateId = (a: InsightTxn, b: InsightTxn): number => cmp(a.date, b.date) || cmp(a.id, b.id);
