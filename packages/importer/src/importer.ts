// importStatement / importStatements: persist parsed statements into a LedgerStore with 3-layer
// dedupe + a secondary row-key check, and soft reconcile. Atomic per file (store.transaction).
// Platform-free.
//
// Secondary row-key check (fixes OFX↔CSV overlap and reissued-FITID doubling):
//   Every row carries rowKey = layer-(c) hash (account|date|cents|desc_norm|n), FITID rows included.
//   When a row's primary dedupeKey is new but an existing txn has the same rowKey AND
//     - that txn came from a different file, and
//     - it was keyed differently (fitid vs row, or a different FITID), and
//     - it has not already been claimed by another row of this file,
//   the row is a likely duplicate: it is NOT inserted, it counts in rowsDup, the matched txn is
//   linked to this statement (so reconcile sums stay right) and a 'likely-duplicate' review item
//   carries the full row so the user can see / restore it. Two real identical same-day charges in
//   one file differ in n, so they never collapse.
//   Near matches (same cents, date within ±2 days, not an exact rowKey match, existing txn first
//   imported from a file of the other format family: OFX/QFX vs CSV) are always inserted, with a
//   'possible-duplicate' review item. A near match is never auto-skipped.
import { computeDedupeKeys, fileSha256 } from './dedupe.js';
import type { LedgerStore } from './ledger.js';
import type {
  BatchStatus,
  ImportOptions,
  ImportResult,
  LedgerAccount,
  LedgerStatement,
  LedgerTxn,
  ReviewItem,
} from './ledger-types.js';
import { reconcileAccount, reviewItemsFor } from './reconcile.js';
import type { ParsedStatement, RawTxn, StatementFormat } from './types.js';

/** Max |date difference| in days for a 'possible-duplicate' near match. */
export const NEAR_MATCH_DAYS = 2;

type FormatFamily = 'fitid' | 'csv';
function family(f: StatementFormat): FormatFamily {
  return f === 'csv' ? 'csv' : 'fitid';
}

function shiftIsoDate(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function dayDiff(a: string, b: string): number {
  const n = (iso: string): number => {
    const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d) / 86_400_000;
  };
  return Math.abs(n(a) - n(b));
}

async function resolveAccount(
  store: LedgerStore,
  parsed: ParsedStatement,
  options: ImportOptions
): Promise<LedgerAccount> {
  if (options.accountId !== undefined) {
    const acct = await store.getAccount(options.accountId);
    if (!acct) throw new Error(`Unknown ledger account ${options.accountId}`);
    return acct;
  }
  const key = parsed.accountId.trim();
  if (key === '') {
    throw new Error(
      `${options.fileName}: statement has no account id; pass ParseStatementOptions.accountId (CSV) or ImportOptions.accountId`
    );
  }
  const type = parsed.accountType ?? null;
  const found = await store.findAccountByKey(key);
  if (!found) return store.createAccount({ externalKey: key, type });
  // Backfill: a CSV (no type) may have created the account before an OFX stated it. First stated type wins.
  if (found.type === null && type !== null) return store.setAccountType(found.id, type);
  return found;
}

function describe(t: { date: string; amountCents: number; payee: string }): string {
  return `${t.date} ${t.amountCents} "${t.payee}"`;
}

/** Import one statement; caller provides the transaction. */
async function importOne(
  store: LedgerStore,
  parsed: ParsedStatement,
  sha: string,
  options: ImportOptions
): Promise<ImportResult> {
  const account = await resolveAccount(store, parsed, options);

  // Layer (a): the exact same file for this account → no-op batch, nothing written.
  const already = await store.findStatementByFileHash(account.id, sha);
  if (already) {
    return {
      batchId: already.id,
      accountId: account.id,
      status: already.status,
      duplicateFile: true,
      rowsSeen: parsed.rowsSeen,
      rowsNew: 0,
      rowsDup: parsed.txns.length,
      reviewItems: [],
    };
  }

  const prior = await store.listStatements(account.id);
  const before = new Map<string, BatchStatus>(prior.map((s) => [s.id, s.status]));
  const priorById = new Map<string, LedgerStatement>(prior.map((s) => [s.id, s]));
  const myFamily = family(parsed.format);
  const otherFamilyExists = prior.some((s) => family(s.format) !== myFamily);

  // Layers (b) + (c) + secondary rowKey.
  const keys = await computeDedupeKeys(parsed, account.externalKey);
  const stmt = await store.insertStatement({
    accountId: account.id,
    fileName: options.fileName,
    fileSha256: sha,
    format: parsed.format,
    periodStart: parsed.periodStart ?? null,
    periodEnd: parsed.periodEnd ?? null,
    closing: parsed.closingBalance
      ? { amountCents: parsed.closingBalance.amountCents, date: parsed.closingBalance.date }
      : null,
    opening: parsed.openingBalance
      ? { amountCents: parsed.openingBalance.amountCents, date: parsed.openingBalance.date }
      : null,
    rowsSeen: parsed.rowsSeen,
  });

  const dupItems: ReviewItem[] = [];
  const item = (
    kind: 'likely-duplicate' | 'possible-duplicate',
    t: RawTxn,
    matched: LedgerTxn,
    reason: string
  ): ReviewItem => ({
    kind,
    accountId: account.id,
    statementId: stmt.id,
    fileName: options.fileName,
    message:
      kind === 'likely-duplicate'
        ? `skipped ${describe(t)} as a likely duplicate of ledger txn ${describe(matched)}: ${reason}`
        : `imported ${describe(t)}, but it may duplicate ledger txn ${describe(matched)}: ${reason}`,
    txn: t,
    matchedTxnId: matched.id,
    reason,
  });

  const linked: string[] = [];
  /** Existing txns already accounted for by a row of this file. */
  const claimed = new Set<string>();
  let rowsNew = 0;
  for (let i = 0; i < parsed.txns.length; i++) {
    const t = parsed.txns[i]!;
    const k = keys[i]!;
    const fitid = k.layer === 'fitid' ? k.dedupeKey.slice('fitid:'.length) : null;
    const incoming: RawTxn = {
      accountId: account.id,
      date: t.date,
      amountCents: t.amountCents,
      payee: t.payee,
      memo: t.memo,
      ...(fitid !== null ? { fitid } : {}),
    };

    // Primary key (layers b/c).
    const primary = await store.findTxnByKey(account.id, k.dedupeKey);
    if (primary) {
      claimed.add(primary.id);
      linked.push(primary.id);
      continue;
    }

    // Secondary rowKey: same row seen under another key in another file.
    const secondary = await store.findTxnByRowKey(account.id, k.rowKey);
    if (
      secondary &&
      secondary.statementId !== stmt.id &&
      !claimed.has(secondary.id) &&
      keyedDifferently(secondary, fitid)
    ) {
      const src = priorById.get(secondary.statementId);
      const reason =
        secondary.fitid === null || fitid === null
          ? `same account, date, amount, description and occurrence as a row from ${src?.fileName ?? 'another file'} keyed by ${secondary.fitid === null ? 'row hash' : `FITID ${secondary.fitid}`}; this row is keyed by ${fitid === null ? 'row hash' : `FITID ${fitid}`}`
          : `same account, date, amount, description and occurrence as a row from ${src?.fileName ?? 'another file'} but a different FITID (${secondary.fitid} vs ${fitid}): reissued FITID`;
      claimed.add(secondary.id);
      linked.push(secondary.id);
      dupItems.push(item('likely-duplicate', incoming, secondary, reason));
      continue;
    }

    const { txn, inserted } = await store.insertTxnIfAbsent({
      accountId: account.id,
      statementId: stmt.id,
      date: t.date,
      amountCents: t.amountCents,
      payee: t.payee,
      memo: t.memo,
      fitid,
      dedupeKey: k.dedupeKey,
      rowKey: k.rowKey,
      descNorm: k.descNorm,
    });
    linked.push(txn.id);
    if (!inserted) {
      // Only possible if the primary key appeared earlier in this same file (repeated FITID).
      continue;
    }
    rowsNew += 1;

    // Near match: inserted, flagged for review, never skipped.
    if (otherFamilyExists) {
      const near = await nearMatch(store, txn, k.rowKey, priorById, myFamily, claimed);
      if (near) {
        const src = priorById.get(near.statementId)!;
        const reason =
          `same amount, ${dayDiff(near.date, txn.date)} day(s) apart` +
          (near.descNorm !== txn.descNorm ? `, description "${near.descNorm}" vs "${txn.descNorm}"` : '') +
          `, from ${src.fileName} (${src.format}) vs this ${parsed.format} file`;
        dupItems.push(item('possible-duplicate', { ...incoming, id: txn.id }, near, reason));
      }
    }
  }
  await store.linkStatementTxns(stmt.id, linked);
  const rowsDup = parsed.txns.length - rowsNew;
  await store.updateStatement(stmt.id, { rowsNew, rowsDup });

  const results = await reconcileAccount(store, account.id);
  const mine = results.find((r) => r.statementId === stmt.id)!;
  const affected = results.filter(
    (r) => r.statementId === stmt.id || before.get(r.statementId) !== r.status
  );

  const result: ImportResult = {
    batchId: stmt.id,
    accountId: account.id,
    status: mine.status,
    duplicateFile: false,
    rowsSeen: parsed.rowsSeen,
    rowsNew,
    rowsDup,
    reviewItems: [...dupItems, ...reviewItemsFor(account.id, affected)],
  };
  if (mine.gap !== null) result.gap = mine.gap; // present whenever checked (0 when verified)
  return result;
}

/** Spec: different key source (fitid vs row) or a different FITID. */
function keyedDifferently(existing: LedgerTxn, fitid: string | null): boolean {
  if ((existing.fitid === null) !== (fitid === null)) return true;
  return existing.fitid !== null && existing.fitid !== fitid;
}

async function nearMatch(
  store: LedgerStore,
  txn: LedgerTxn,
  rowKey: string,
  priorById: ReadonlyMap<string, LedgerStatement>,
  myFamily: FormatFamily,
  claimed: ReadonlySet<string>
): Promise<LedgerTxn | null> {
  const window = await store.listTxns(txn.accountId, {
    after: shiftIsoDate(txn.date, -(NEAR_MATCH_DAYS + 1)),
    before: shiftIsoDate(txn.date, NEAR_MATCH_DAYS + 1),
  });
  let best: LedgerTxn | null = null;
  let bestDelta = Infinity;
  for (const c of window) {
    if (c.id === txn.id || c.amountCents !== txn.amountCents || claimed.has(c.id)) continue;
    if (c.rowKey === rowKey) continue; // exact rowKey: handled by the secondary check
    const src = priorById.get(c.statementId);
    if (src === undefined || family(src.format) === myFamily) continue; // same file or same family
    const delta = dayDiff(c.date, txn.date);
    if (delta < bestDelta) {
      best = c;
      bestDelta = delta;
    }
  }
  return best;
}

/**
 * Import one parsed statement from a file. Atomic: on any failure nothing is written.
 * For a multi-statement file (OFX with several STMTRS/CCSTMTRS) use importStatements.
 */
export async function importStatement(
  store: LedgerStore,
  parsed: ParsedStatement,
  fileBytes: string | Uint8Array,
  options: ImportOptions
): Promise<ImportResult> {
  const sha = await fileSha256(fileBytes);
  return store.transaction(() => importOne(store, parsed, sha, options));
}

/**
 * Import every statement of one file (ParseStatementResult.statements), each under its own
 * account. Layer (a) still keys on the file sha256 per account, so re-importing a multi-account
 * file is a no-op for every account. Atomic for the whole file. Results are in statement order.
 * Throws if two statements resolve to the same ledger account, or if ImportOptions.accountId is
 * forced for more than one statement (both would silently drop the later statement's rows).
 */
export async function importStatements(
  store: LedgerStore,
  statements: readonly ParsedStatement[],
  fileBytes: string | Uint8Array,
  options: ImportOptions
): Promise<ImportResult[]> {
  if (options.accountId !== undefined && statements.length > 1) {
    throw new Error(
      `${options.fileName}: ImportOptions.accountId cannot be forced for a file with ${statements.length} statements`
    );
  }
  const sha = await fileSha256(fileBytes);
  return store.transaction(async () => {
    const out: ImportResult[] = [];
    const seen = new Set<string>();
    for (const parsed of statements) {
      const r = await importOne(store, parsed, sha, options);
      if (seen.has(r.accountId)) {
        throw new Error(
          `${options.fileName}: more than one statement for account ${parsed.accountId}; refusing to import a file whose statements cannot be told apart`
        );
      }
      seen.add(r.accountId);
      out.push(r);
    }
    return out;
  });
}
