import { isoToDays } from './dates.js';

/** Minimal txn shape the detectors need (decoupled from ledger/merchant/categorize modules). */
export interface DetectTxn {
  id: string;
  accountId: string;
  /** ISO YYYY-MM-DD */
  date: string;
  /** Signed integer cents, negative = outflow */
  amountCents: number;
  merchantKey: string;
  categoryId?: string | null;
}

export interface DetectAccount {
  id: string;
  kind: string; // 'checking' | 'savings' | 'credit_card' | ...
}

export type TransferKind = 'transfer' | 'debt_payment';

export interface TransferPair {
  outTxnId: string;
  inTxnId: string;
  kind: TransferKind;
  /** in.date - out.date in days (signed; within ±MAX_TRANSFER_GAP_DAYS) */
  dayGap: number;
  /** 0..1: 0.95 at gap 0, -0.1 per day of gap, -0.15 if either leg had a competing candidate */
  confidence: number;
}

export const MAX_TRANSFER_GAP_DAYS = 3;

const SOURCE_KINDS = new Set(['checking', 'savings', 'money_market']);
const DEBT_KINDS = new Set(['credit_card', 'credit_line', 'loan']);

/**
 * Pairs opposite exact amounts across two different accounts within ±3 days.
 * Outflow from checking/savings/money_market into a credit_card/credit_line/loan = 'debt_payment'.
 * Each txn is in at most one pair. Ambiguity is resolved greedily: smallest |gap| first, then
 * (outTxnId, inTxnId) in code-unit order — fully deterministic and input-order independent.
 */
export function findTransfers(
  txns: readonly DetectTxn[],
  accounts: readonly DetectAccount[],
): TransferPair[] {
  const kindOf = new Map(accounts.map((a) => [a.id, a.kind]));
  const known = (t: DetectTxn) => kindOf.has(t.accountId);
  const outs = txns.filter((t) => t.amountCents < 0 && known(t));
  const ins = txns.filter((t) => t.amountCents > 0 && known(t));

  const inByAmount = new Map<number, { t: DetectTxn; day: number }[]>();
  for (const t of ins) {
    const list = inByAmount.get(t.amountCents) ?? [];
    list.push({ t, day: isoToDays(t.date) });
    inByAmount.set(t.amountCents, list);
  }

  interface Cand { o: DetectTxn; i: DetectTxn; gap: number }
  const cands: Cand[] = [];
  const candCount = new Map<string, number>();
  for (const o of outs) {
    const od = isoToDays(o.date);
    for (const { t: i, day } of inByAmount.get(-o.amountCents) ?? []) {
      if (i.accountId === o.accountId) continue;
      const gap = day - od;
      if (Math.abs(gap) > MAX_TRANSFER_GAP_DAYS) continue;
      cands.push({ o, i, gap });
      candCount.set(o.id, (candCount.get(o.id) ?? 0) + 1);
      candCount.set(i.id, (candCount.get(i.id) ?? 0) + 1);
    }
  }
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  cands.sort(
    (a, b) =>
      Math.abs(a.gap) - Math.abs(b.gap) ||
      // prefer inflow on/after outflow when |gap| ties
      (b.gap >= 0 ? 1 : 0) - (a.gap >= 0 ? 1 : 0) ||
      cmp(a.o.id, b.o.id) ||
      cmp(a.i.id, b.i.id),
  );

  const used = new Set<string>();
  const pairs: TransferPair[] = [];
  for (const c of cands) {
    if (used.has(c.o.id) || used.has(c.i.id)) continue;
    used.add(c.o.id);
    used.add(c.i.id);
    const debt =
      SOURCE_KINDS.has(kindOf.get(c.o.accountId) ?? '') &&
      DEBT_KINDS.has(kindOf.get(c.i.accountId) ?? '');
    const ambiguous = (candCount.get(c.o.id) ?? 0) > 1 || (candCount.get(c.i.id) ?? 0) > 1;
    const confidence = Math.max(0, 0.95 - 0.1 * Math.abs(c.gap) - (ambiguous ? 0.15 : 0));
    pairs.push({
      outTxnId: c.o.id,
      inTxnId: c.i.id,
      kind: debt ? 'debt_payment' : 'transfer',
      dayGap: c.gap,
      confidence: Math.round(confidence * 100) / 100,
    });
  }
  return pairs.sort((a, b) => cmp(a.outTxnId, b.outTxnId));
}
