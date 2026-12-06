// importStatement / importStatements: persist parsed statements into a LedgerStore with 3-layer
// dedupe + cross-file multiset matching, and soft reconcile. Atomic per file (store.transaction).
// Platform-free.
//
// Matching one file's rows against the ledger (fixes OFX↔CSV overlap and reissued-FITID
// doubling without ever dropping a distinct txn):
//   Pass 1: every row with a FITID that is already in the ledger (layer b) claims that txn.
//   Pass 2: the remaining rows are grouped by (date, cents, desc_norm). A group with N rows here
//     and E ledger txns of the same group not claimed in pass 1 inserts max(0, N − E) rows and
//     matches the other min(N, E) to those txns (oldest first). Order inside a file never
//     matters, and two real identical charges never collapse (a superset file with one more
//     identical charge inserts exactly one).
//     A match is silent when both sides are row-hash keyed (plain layer-c overlap, CSV↔CSV).
//     A match across key types (FITID row vs row-hash txn or vice versa, or a different FITID:
//     reissued) is a likely duplicate: the row is NOT inserted, it counts in rowsDup and
//     rowsLikelyDup, and a 'likely-duplicate' review item carries the full row so the user can
//     see / restore it. A statement with rowsLikelyDup > 0 is never 'verified' (reconcile.ts):
//     its balance only adds up if those rows really are the matched txns.
//   Every statement links each ledger txn at most once, in file order.
//   Near matches (same cents, date within ±2 days, not the same group, existing txn first
//   imported from a file of the other format family: OFX/QFX vs CSV) are always inserted, with a
//   'possible-duplicate' review item. A near match is never auto-skipped.
import { computeDedupeKeys, fileSha256, rowDedupeKey, type DedupeKey } from './dedupe.js';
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

  // Layers (b) + (c) + multiset matching.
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

  const rows = parsed.txns.map((t, i): Row => {
    const k = keys[i]!;
    const fitid = k.layer === 'fitid' ? k.dedupeKey.slice('fitid:'.length) : null;
    return {
      t,
      k,
      fitid,
      group: `${t.date}|${t.amountCents}|${k.descNorm}`,
      incoming: {
        accountId: account.id,
        date: t.date,
        amountCents: t.amountCents,
        payee: t.payee,
        memo: t.memo,
        ...(fitid !== null ? { fitid } : {}),
      },
    };
  });
  /** Ledger txn each row resolved to (matched or inserted), by row index. */
  const target: (string | null)[] = rows.map(() => null);
  /** Existing txns already accounted for by a row of this file. */
  const claimed = new Set<string>();

  // Pass 1: exact FITID matches claim their txns first, so no group count below can take them.
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.fitid === null) continue;
    const hit = await store.findTxnByKey(account.id, r.k.dedupeKey);
    if (hit) {
      target[i] = hit.id;
      claimed.add(hit.id);
    }
  }

  // Pass 2: multiset count per (date, cents, desc_norm) group over the remaining rows. A group
  // with N rows here and E unclaimed ledger txns inserts max(0, N − E) rows and matches the rest,
  // so file order never matters and identical real charges never collapse.
  const groups = new Map<string, number[]>();
  for (let i = 0; i < rows.length; i++) {
    if (target[i] !== null) continue;
    const g = rows[i]!.group;
    const list = groups.get(g);
    if (list) list.push(i);
    else groups.set(g, [i]);
  }
  /** Fetch every group's candidates before any insert, so this file never matches its own rows. */
  const candidates = new Map<string, LedgerTxn[]>();
  for (const [g, idx] of groups) {
    const { t, k } = rows[idx[0]!]!;
    const day = await store.listTxns(account.id, {
      after: shiftIsoDate(t.date, -1),
      before: shiftIsoDate(t.date, 1),
    });
    candidates.set(
      g,
      day.filter((c) => c.amountCents === t.amountCents && c.descNorm === k.descNorm && !claimed.has(c.id))
    );
  }

  let rowsNew = 0;
  let rowsLikelyDup = 0;
  const inserted: { row: Row; txn: LedgerTxn }[] = [];
  const usedKeys = new Set<string>();
  for (const [g, idx] of groups) {
    const pool = [...candidates.get(g)!]; // (date, seq) order
    const take = (pred: (c: LedgerTxn) => boolean): LedgerTxn | null => {
      const at = pool.findIndex(pred);
      return at < 0 ? null : pool.splice(at, 1)[0]!;
    };
    const open: number[] = [];
    // Same key type first: a row-hash row vs a row-hash txn is plain layer-(c) dedupe (silent).
    for (const i of idx) {
      const r = rows[i]!;
      const m = r.fitid === null ? take((c) => c.fitid === null) : null;
      if (m) {
        target[i] = m.id;
        claimed.add(m.id);
      } else open.push(i);
    }
    // Then any differently-keyed txn: likely duplicate, skipped and flagged.
    const toInsert: number[] = [];
    for (const i of open) {
      const r = rows[i]!;
      const m = take(() => true);
      if (!m) {
        toInsert.push(i);
        continue;
      }
      target[i] = m.id;
      claimed.add(m.id);
      rowsLikelyDup += 1;
      const src = priorById.get(m.statementId);
      const from = src?.fileName ?? 'another file';
      const n = idx.length;
      const e = candidates.get(g)!.length;
      const counts = `this file has ${n} such row(s), the ledger already had ${e} not matched by FITID`;
      const reason =
        m.fitid === null || r.fitid === null
          ? `same account, date, amount and description as a row from ${from} keyed by ${m.fitid === null ? 'row hash' : `FITID ${m.fitid}`}; this row is keyed by ${r.fitid === null ? 'row hash' : `FITID ${r.fitid}`} (${counts})`
          : `same account, date, amount and description as a row from ${from} but a different FITID (${m.fitid} vs ${r.fitid}): reissued FITID (${counts})`;
      dupItems.push(item('likely-duplicate', r.incoming, m, reason));
    }
    for (const i of toInsert) {
      const r = rows[i]!;
      let dedupeKey = r.k.dedupeKey;
      if (r.fitid === null) {
        // Lowest occurrence n whose layer-(c) key is free in the ledger and in this file.
        for (let n = 0; ; n++) {
          dedupeKey = await rowDedupeKey(account.externalKey, r.t.date, r.t.amountCents, r.k.descNorm, n);
          if (!usedKeys.has(dedupeKey) && !(await store.findTxnByKey(account.id, dedupeKey))) break;
        }
      }
      usedKeys.add(dedupeKey);
      const res = await store.insertTxnIfAbsent({
        accountId: account.id,
        statementId: stmt.id,
        date: r.t.date,
        amountCents: r.t.amountCents,
        payee: r.t.payee,
        memo: r.t.memo,
        fitid: r.fitid,
        dedupeKey,
        rowKey: r.fitid === null ? dedupeKey : r.k.rowKey,
        descNorm: r.k.descNorm,
      });
      target[i] = res.txn.id;
      // Not inserted only when this file repeats a FITID: one txn, the repeat counts as a dup.
      if (res.inserted) {
        rowsNew += 1;
        inserted.push({ row: r, txn: res.txn });
      }
    }
  }

  // Near match: inserted, flagged for review, never skipped.
  if (otherFamilyExists) {
    for (const { row, txn } of inserted) {
      const near = await nearMatch(store, txn, priorById, myFamily, claimed);
      if (!near) continue;
      const src = priorById.get(near.statementId)!;
      const reason =
        `same amount, ${dayDiff(near.date, txn.date)} day(s) apart` +
        (near.descNorm !== txn.descNorm ? `, description "${near.descNorm}" vs "${txn.descNorm}"` : '') +
        `, from ${src.fileName} (${src.format}) vs this ${parsed.format} file`;
      dupItems.push(item('possible-duplicate', { ...row.incoming, id: txn.id }, near, reason));
    }
  }

  // File order, each txn once (a txn is never linked twice to one statement).
  const linked = [...new Set(target.map((id) => id!))];
  await store.linkStatementTxns(stmt.id, linked);
  const rowsDup = parsed.txns.length - rowsNew;
  await store.updateStatement(stmt.id, { rowsNew, rowsDup, rowsLikelyDup });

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

interface Row {
  t: RawTxn;
  k: DedupeKey;
  fitid: string | null;
  /** (date, cents, desc_norm): the multiset-count group. */
  group: string;
  incoming: RawTxn;
}

async function nearMatch(
  store: LedgerStore,
  txn: LedgerTxn,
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
    // Same group: already settled by the multiset count.
    if (c.date === txn.date && c.descNorm === txn.descNorm) continue;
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
