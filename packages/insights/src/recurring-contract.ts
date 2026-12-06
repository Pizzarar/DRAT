// Copied from @import packages/importer/src/types.ts (published contract, docs/PLAN_IMPORT_M1.md).
// SI-ADAPT swaps this file for an import.

export type Cadence = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';
export type SeriesKind = 'subscription' | 'bill' | 'income' | 'debt_payment';
export interface SeriesCharge { txnId: string; date: string; amountCents: number } // signed, neg = outflow
export interface RecurringSeries {
  id: string;                  // stable: hash(accountId, merchantKey, cadence)
  merchant: string;            // display name, normalized ("Netflix")
  merchantKey: string;         // normalized key used for matching ("netflix")
  accountId: string;
  cadence: Cadence;
  kind: SeriesKind;
  categoryId: string | null;
  charges: SeriesCharge[];     // ascending by date
  typicalAmountCents: number;  // median of charges
  nextExpectedDate: string;    // ISO
  confidence: number;          // 0..1
}
