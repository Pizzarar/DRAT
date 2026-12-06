import type { InsightTxn } from '../src/types';

let n = 0;
export const tx = (date: string, amountCents: number, merchant: string, categoryId: string | null, isTransfer = false): InsightTxn => ({
  id: `t${++n}`, date, amountCents, accountId: 'chk', merchant, categoryId, isTransfer,
});
