/** Input contract (local; SI-ADAPT maps Core facts to this). Integer cents, negative = outflow. */
export interface InsightTxn {
  id: string;
  /** ISO date YYYY-MM-DD */
  date: string;
  amountCents: number;
  accountId: string;
  merchant: string;
  categoryId: string | null;
  isTransfer: boolean;
}

/** Month key, YYYY-MM */
export type Month = string;

export const UNCATEGORIZED = 'uncategorized';
