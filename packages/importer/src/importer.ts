// importStatement: persist one parsed statement file into a LedgerStore with 3-layer dedupe and
// soft reconcile. Atomic per file (store.transaction). Platform-free.
import { computeDedupeKeys, fileSha256 } from './dedupe.js';
import type { LedgerStore } from './ledger.js';
import type { BatchStatus, ImportOptions, ImportResult, LedgerAccount } from './ledger-types.js';
import { reconcileAccount, reviewItemsFor } from './reconcile.js';
import type { ParsedStatement } from './types.js';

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

export async function importStatement(
  store: LedgerStore,
  parsed: ParsedStatement,
  fileBytes: string | Uint8Array,
  options: ImportOptions
): Promise<ImportResult> {
  return store.transaction(async () => {
    const account = await resolveAccount(store, parsed, options);
    const sha = await fileSha256(fileBytes);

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

    const before = new Map<string, BatchStatus>(
      (await store.listStatements(account.id)).map((s) => [s.id, s.status])
    );

    // Layers (b) + (c).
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

    const linked: string[] = [];
    let rowsNew = 0;
    for (let i = 0; i < parsed.txns.length; i++) {
      const t = parsed.txns[i]!;
      const k = keys[i]!;
      const { txn, inserted } = await store.insertTxnIfAbsent({
        accountId: account.id,
        statementId: stmt.id,
        date: t.date,
        amountCents: t.amountCents,
        payee: t.payee,
        memo: t.memo,
        fitid: k.layer === 'fitid' ? k.dedupeKey.slice('fitid:'.length) : null,
        dedupeKey: k.dedupeKey,
        descNorm: k.descNorm,
      });
      if (inserted) rowsNew += 1;
      linked.push(txn.id);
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
      reviewItems: reviewItemsFor(account.id, affected),
    };
    if (mine.gap !== null) result.gap = mine.gap; // present whenever checked (0 when verified)
    return result;
  });
}
