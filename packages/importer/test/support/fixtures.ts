// Shared loader for fixtures/statements (truth.json + parsed statements) used by ledger tests.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryLedgerStore, confirmProposal, parseStatement, type CsvProfile, type LedgerStore, type ParsedStatement } from '../../src/index.js';
import { SqliteLedgerStore } from '../../cli/sqlite-store.js';

const here = dirname(fileURLToPath(import.meta.url));
export const fixturesDir = resolve(here, '../../../../fixtures/statements');

export interface TruthAccount {
  id: string;
  type: 'checking' | 'savings' | 'credit_card';
  maskedId: string;
  uniqueTxnCount: number;
}
export interface TruthTxn {
  id: string;
  accountId: string;
  date: string;
  amountCents: number;
  rawPayee: string;
  memo: string;
  fitid: string | null;
  files: string[];
}
export interface TruthStatement {
  file: string;
  accountId: string;
  format: string;
  kind: 'monthly' | 'overlap';
  periodStart: string;
  periodEnd: string;
  openingCents: number;
  closingCents: number;
  closingInFile: boolean;
  txnCount: number;
  chainIndex: number | null;
  reconciles: boolean;
  gapCents: number;
}
export interface TruthDuplicate {
  accountId: string;
  date: string;
  amountCents: number;
  rawPayee: string;
  txnIds: string[];
}
export interface Truth {
  accounts: TruthAccount[];
  txns: TruthTxn[];
  statements: TruthStatement[];
  duplicates: TruthDuplicate[];
}

export const truth: Truth = JSON.parse(
  new TextDecoder('utf-8').decode(readFileSync(join(fixturesDir, 'truth.json')))
) as Truth;

export const truthAccountById = new Map(truth.accounts.map((a) => [a.id, a]));

export interface FixtureFile {
  meta: TruthStatement;
  bytes: Uint8Array;
  parsed: ParsedStatement;
}

let cached: FixtureFile[] | null = null;

/** Every truth statement, parsed, in chronological order (period end, then period start, then name). */
export function loadFixtures(): FixtureFile[] {
  if (cached) return cached;
  const profiles: CsvProfile[] = [];
  const out: FixtureFile[] = [];
  const ordered = [...truth.statements].sort(
    (a, b) =>
      a.periodEnd.localeCompare(b.periodEnd) ||
      a.periodStart.localeCompare(b.periodStart) ||
      a.file.localeCompare(b.file)
  );
  for (const meta of ordered) {
    const bytes = readFileSync(join(fixturesDir, meta.file));
    // CSV has no account id in the file: the user picks the account; use truth's masked id so
    // CSV and OFX statements of the same account land in one ledger account.
    const accountId = meta.file.endsWith('.csv') ? truthAccountById.get(meta.accountId)!.maskedId : undefined;
    const opts = { fileName: meta.file, profiles, ...(accountId !== undefined ? { accountId } : {}) };
    let res = parseStatement(bytes, opts);
    if (res.kind === 'needs-mapping') {
      // CSV dialect 3: confirm the wizard proposal once, with invert (charges exported positive).
      profiles.push(confirmProposal(res.proposal, { invert: true }));
      res = parseStatement(bytes, opts);
    }
    if (res.kind !== 'parsed') throw new Error(`${meta.file}: not parsed`);
    if (res.statements.length !== 1) throw new Error(`${meta.file}: expected 1 statement, got ${res.statements.length}`);
    out.push({ meta, bytes, parsed: res.statements[0]! });
  }
  cached = out;
  return out;
}

export interface StoreFactory {
  name: string;
  make: () => LedgerStore;
}

export const storeFactories: StoreFactory[] = [
  { name: 'MemoryLedgerStore', make: () => new MemoryLedgerStore() },
  { name: 'SqliteLedgerStore', make: () => new SqliteLedgerStore(':memory:') },
];

/** Deterministic PRNG (mulberry32) for shuffles. */
export function shuffled<T>(xs: readonly T[], seed: number): T[] {
  let a = seed >>> 0;
  const rand = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Order-independent, id-free view of the whole ledger. */
export async function snapshotLedger(store: LedgerStore, opts: { counts: boolean }): Promise<unknown> {
  const accounts = (await store.listAccounts()).sort((a, b) => a.externalKey.localeCompare(b.externalKey));
  const out = [];
  for (const a of accounts) {
    const txns = (await store.listTxns(a.id))
      .map((t) => ({
        date: t.date,
        amountCents: t.amountCents,
        payee: t.payee,
        memo: t.memo,
        fitid: t.fitid,
        dedupeKey: t.dedupeKey,
        descNorm: t.descNorm,
      }))
      .sort((x, y) => x.date.localeCompare(y.date) || x.dedupeKey.localeCompare(y.dedupeKey));
    const statements = [];
    for (const s of (await store.listStatements(a.id)).sort((x, y) => x.fileName.localeCompare(y.fileName))) {
      statements.push({
        fileName: s.fileName,
        fileSha256: s.fileSha256,
        format: s.format,
        periodStart: s.periodStart,
        periodEnd: s.periodEnd,
        closing: s.closing && { amountCents: s.closing.amountCents, date: s.closing.date },
        opening: s.opening && { amountCents: s.opening.amountCents, date: s.opening.date },
        rowsSeen: s.rowsSeen,
        ...(opts.counts ? { rowsNew: s.rowsNew, rowsDup: s.rowsDup } : {}),
        status: s.status,
        gapCents: s.gapCents,
        reconcileNote: s.reconcileNote,
        txnKeys: (await store.listStatementTxns(s.id)).map((t) => t.dedupeKey),
      });
    }
    out.push({ externalKey: a.externalKey, type: a.type, txns, statements });
  }
  return out;
}
