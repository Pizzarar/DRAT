// Soft reconcile per account (PLAN_IMPORT_M1 block C). Never rejects a file: mismatches become
// status 'unverified' + a review item, anything uncheckable becomes 'unchecked' with the reason.
//
// A statement with rows skipped as likely duplicates (rowsLikelyDup > 0, see importer.ts) is
// never 'verified': a zero gap becomes 'unchecked' with the reason; a nonzero gap stays 'unverified'.
//
// Sign convention (matches fixtures truth.json `gapCents`):
//   gap = closing − (opening + Σtxns)
// Negative gap = the bank's closing is LOWER than the file explains (an outflow is missing from the
// file, e.g. chk_2026-04.ofx: a $15 wire fee posted but not exported → gap −1500). Positive = an
// inflow is missing.
//
// Algorithm (recomputed over ALL statements of the account on every import, so the final result
// is independent of import order):
// 1. Chain = maximum set of non-overlapping statement periods (interval scheduling, earliest end
//    first; ties broken deterministically by content). Periods may touch on a boundary day.
//    Two statements with the identical period (a re-export with different bytes, e.g. a
//    single-day statement) are never both chained: the second is off-chain and reconciles against
//    the same predecessor instead of chaining off its twin (no false gap).
//    Files whose period overlaps a chain member (e.g. chk_2026-02-15_2026-03-15.ofx) are "off-chain".
// 2. Walk the chain in period order. Opening = previous statement's closing (or the previous
//    expected balance carried through statements that have no closing). A chain break (period gap
//    > 1 day for declared OFX periods, > 20 days when either side is CSV, whose period is just its
//    txn-date range) means a statement is missing, so the carried balance is dropped.
//    Fallback opening: the file's own derived opening (CSV running-balance column).
//    The stated closing always becomes the next anchor, so one bad statement never cascades.
// 3. Off-chain statements: opening = balance at the end of the latest chain statement ending
//    before this period starts + Σ ledger txns between that end and this period's start (txns from
//    every file, deduped). Requires the chain to cover that window; else 'unchecked'.
import { derived, stated, type DerivedResolved, type Resolved, type SourceRef } from '@clearpath/contract';
import type { LedgerStore } from './ledger.js';
import type {
  BatchStatus,
  LedgerStatement,
  ReviewItem,
  StatementReconcile,
} from './ledger-types.js';

export const GAP_FORMULA = 'closing − (opening + Σtxns)';
const DECLARED_PERIOD_MAX_GAP_DAYS = 1;
const CSV_PERIOD_MAX_GAP_DAYS = 20;

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

function stmtRef(s: LedgerStatement): SourceRef {
  return { kind: 'statement', id: s.id };
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

interface Dated extends LedgerStatement {
  periodStart: string;
  periodEnd: string;
}

function isDated(s: LedgerStatement): s is Dated {
  return s.periodStart !== null && s.periodEnd !== null;
}

/** Interval scheduling by earliest end → max number of non-overlapping periods. */
function pickChain(stmts: readonly LedgerStatement[]): Dated[] {
  const dated = stmts.filter(isDated).sort(
    (a, b) =>
      cmp(a.periodEnd, b.periodEnd) ||
      cmp(b.periodStart, a.periodStart) || // shorter period first
      cmp(a.fileName, b.fileName) ||
      cmp(a.fileSha256, b.fileSha256)
  );
  const chain: Dated[] = [];
  for (const s of dated) {
    const last = chain[chain.length - 1];
    const samePeriod =
      last !== undefined && s.periodStart === last.periodStart && s.periodEnd === last.periodEnd;
    if (last === undefined || (s.periodStart >= last.periodEnd && !samePeriod)) chain.push(s);
  }
  return chain;
}

function sumCents(xs: readonly { amountCents: number }[]): number {
  let total = 0;
  for (const x of xs) total += x.amountCents;
  return total;
}

function checked(
  s: LedgerStatement,
  opening: Resolved<number>,
  txnSum: number,
  inChain: boolean,
  how: string
): StatementReconcile {
  const closing = s.closing!;
  const gapCents = closing.amountCents - (opening.value + txnSum);
  if (gapCents === 0 && s.rowsLikelyDup > 0) {
    // Balanced only by counting rows skipped as likely duplicates as the ledger txns they matched;
    // if one of them is really a distinct txn, it is missing and the zero gap is hiding it.
    return unchecked(
      s,
      inChain,
      opening,
      `unchecked: balances (${how}) only if the ${s.rowsLikelyDup} row(s) skipped as likely duplicates are the ledger txns they matched; confirm or restore them (likely-duplicate review items)`
    );
  }
  const closingR = stated(closing.amountCents, {
    label: 'closing balance',
    from: [{ kind: 'balance', id: closing.id }, stmtRef(s)],
  });
  const sumR = derived(txnSum, 'Σ statement txns', [], {
    label: 'statement txn total',
    from: [stmtRef(s)],
  });
  const gap = derived(gapCents, GAP_FORMULA, [closingR, opening, sumR], {
    label: 'reconcile gap',
    from: [stmtRef(s), { kind: 'balance', id: closing.id }, ...(opening.from ?? [])],
  });
  const status: BatchStatus = gapCents === 0 ? 'verified' : 'unverified';
  const note =
    gapCents === 0
      ? `reconciles: ${how}`
      : `does not reconcile (${how}): closing ${closing.amountCents} vs opening ${opening.value} + txns ${txnSum}, gap ${gapCents}`;
  return { statementId: s.id, fileName: s.fileName, status, inChain, opening, gap, note };
}

function unchecked(
  s: LedgerStatement,
  inChain: boolean,
  opening: Resolved<number> | null,
  note: string
): StatementReconcile {
  return { statementId: s.id, fileName: s.fileName, status: 'unchecked', inChain, opening, gap: null, note };
}

function fileOpening(s: LedgerStatement): Resolved<number> | null {
  if (s.opening === null) return null;
  return derived(s.opening.amountCents, 'first row running balance − first row amount', [], {
    label: 'opening balance',
    from: [{ kind: 'balance', id: s.opening.id }, stmtRef(s)],
  });
}

/** Pure computation over the store's current state (no writes). Results in statement insertion order. */
export async function computeReconcile(
  store: LedgerStore,
  accountId: string
): Promise<StatementReconcile[]> {
  const stmts = await store.listStatements(accountId);
  const sums = new Map<string, number>();
  for (const s of stmts) sums.set(s.id, sumCents(await store.listStatementTxns(s.id)));

  const chain = pickChain(stmts);
  const results = new Map<string, StatementReconcile>();
  /** Expected balance at the END of each chain statement (null = unknown). */
  const endBalance = new Map<string, Resolved<number> | null>();
  const breakBefore = new Set<string>();

  let running: Resolved<number> | null = null;
  let prev: Dated | null = null;
  for (const s of chain) {
    const txnSum = sums.get(s.id)!;
    let missingPrev = false;
    if (prev !== null) {
      const maxGap =
        prev.format === 'csv' || s.format === 'csv'
          ? CSV_PERIOD_MAX_GAP_DAYS
          : DECLARED_PERIOD_MAX_GAP_DAYS;
      if (dayNumber(s.periodStart) - dayNumber(prev.periodEnd) > maxGap) {
        missingPrev = true;
        breakBefore.add(s.id);
        running = null;
      }
    }

    const opening: Resolved<number> | null = running ?? fileOpening(s);
    const how = running !== null ? 'previous statement closing' : 'opening derived from the file';
    let r: StatementReconcile;
    if (s.closing === null) {
      r = unchecked(s, true, opening, 'unchecked: file has no closing balance');
    } else if (opening === null) {
      r = unchecked(
        s,
        true,
        null,
        prev === null
          ? 'unchecked: first statement for this account, no previous closing balance to chain from'
          : missingPrev
            ? 'unchecked: previous statement period missing (gap in the chain), no opening balance'
            : 'unchecked: previous statement has no closing balance, no opening balance'
      );
    } else {
      r = checked(s, opening, txnSum, true, how);
    }
    results.set(s.id, r);

    if (s.closing !== null) {
      running = stated(s.closing.amountCents, {
        label: 'closing balance',
        from: [{ kind: 'balance', id: s.closing.id }, stmtRef(s)],
      });
    } else if (opening !== null) {
      running = derived(opening.value + txnSum, 'opening + Σtxns (no closing in file)', [opening], {
        label: 'expected closing balance',
        from: [stmtRef(s)],
      });
    } else {
      running = null;
    }
    endBalance.set(s.id, running);
    prev = s;
  }

  const inChain = new Set(chain.map((s) => s.id));
  for (const s of stmts) {
    if (inChain.has(s.id)) continue;
    results.set(s.id, await reconcileOffChain(store, s, chain, endBalance, breakBefore, sums.get(s.id)!));
  }

  return stmts.map((s) => results.get(s.id)!);
}

async function reconcileOffChain(
  store: LedgerStore,
  s: LedgerStatement,
  chain: readonly Dated[],
  endBalance: ReadonlyMap<string, Resolved<number> | null>,
  breakBefore: ReadonlySet<string>,
  txnSum: number
): Promise<StatementReconcile> {
  if (!isDated(s)) return unchecked(s, false, null, 'unchecked: statement has no period');

  const fallback = (why: string): StatementReconcile => {
    const own = fileOpening(s);
    if (own !== null && s.closing !== null) return checked(s, own, txnSum, false, 'opening derived from the file');
    return unchecked(s, false, null, `unchecked: overlapping statement, ${why}`);
  };
  if (s.closing === null) return unchecked(s, false, null, 'unchecked: file has no closing balance');

  // P = last chain statement ending strictly before this period starts.
  let pIdx = -1;
  for (let i = 0; i < chain.length; i++) if (chain[i]!.periodEnd < s.periodStart) pIdx = i;
  if (pIdx < 0) return fallback('no earlier statement to anchor its opening balance');

  // The window (P.end, s.start) must be covered: either empty, or the next chain statement follows P without a break.
  const p = chain[pIdx]!;
  const next = chain[pIdx + 1];
  const windowEmpty = dayNumber(s.periodStart) - dayNumber(p.periodEnd) <= 1;
  if (!windowEmpty && (next === undefined || breakBefore.has(next.id))) {
    return fallback('ledger does not cover the days before its period');
  }

  // A = latest chain statement at/before P with a known end balance, without crossing a chain break.
  let aIdx = pIdx;
  while (aIdx >= 0 && (endBalance.get(chain[aIdx]!.id) ?? null) === null) {
    if (breakBefore.has(chain[aIdx]!.id)) break;
    aIdx -= 1;
  }
  const a = aIdx >= 0 ? chain[aIdx]! : undefined;
  const anchor = a === undefined ? null : (endBalance.get(a.id) ?? null);
  if (a === undefined || anchor === null) return fallback('no known balance before its period');

  const between = await store.listTxns(s.accountId, { after: a.periodEnd, before: s.periodStart });
  const betweenSum = sumCents(between);
  const opening = derived(
    anchor.value + betweenSum,
    `balance at ${a.periodEnd} + Σ ledger txns dated after ${a.periodEnd} and before ${s.periodStart}`,
    [anchor],
    { label: 'opening balance', from: [stmtRef(a), ...between.map((t) => ({ kind: 'txn' as const, id: t.id }))] }
  );
  return checked(s, opening, txnSum, false, 'opening from ledger balance before the overlapping period');
}

/** Recompute and persist status/gap/note for every statement of the account. */
export async function reconcileAccount(
  store: LedgerStore,
  accountId: string
): Promise<StatementReconcile[]> {
  const results = await computeReconcile(store, accountId);
  for (const r of results) {
    await store.updateStatement(r.statementId, {
      status: r.status,
      gapCents: r.gap === null ? null : r.gap.value,
      reconcileNote: r.note,
    });
  }
  return results;
}

/** Review items for reconcile results ('verified' yields none). */
export function reviewItemsFor(accountId: string, results: readonly StatementReconcile[]): ReviewItem[] {
  const items: ReviewItem[] = [];
  for (const r of results) {
    if (r.status === 'unverified') {
      const item: ReviewItem = {
        kind: 'reconcile-unverified',
        accountId,
        statementId: r.statementId,
        fileName: r.fileName,
        message: r.note,
      };
      if (r.gap !== null) item.gap = r.gap as DerivedResolved<number>;
      items.push(item);
    } else if (r.status === 'unchecked') {
      items.push({
        kind: 'reconcile-unchecked',
        accountId,
        statementId: r.statementId,
        fileName: r.fileName,
        message: r.note,
      });
    }
  }
  return items;
}
