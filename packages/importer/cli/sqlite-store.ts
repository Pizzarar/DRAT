// SqliteLedgerStore: node:sqlite implementation of LedgerStore (Node-only: CLI + tests).
// WORKAROUND until @core-2 storage/schema lands → IMPORT-STORE-SWAP, IMPORT-SCHEMA-ADAPT.
// Same contract as MemoryLedgerStore (test/ledger-store.test.ts runs against both).
import { DatabaseSync, type SqlValue } from 'node:sqlite';
import { uuidv7 } from '../src/id.js';
import type {
  LedgerAccount,
  LedgerBalance,
  LedgerStatement,
  LedgerStore,
  LedgerTxn,
  NewAccount,
  NewStatement,
  NewTxn,
  StatementPatch,
  TxnRange,
} from '../src/ledger.js';
import type { AccountType, StatementFormat } from '../src/types.js';

const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  external_key TEXT NOT NULL UNIQUE,
  type TEXT
);
CREATE TABLE IF NOT EXISTS statements (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  file_name TEXT NOT NULL,
  file_sha256 TEXT NOT NULL,
  format TEXT NOT NULL,
  period_start TEXT,
  period_end TEXT,
  closing_id TEXT, closing_cents INTEGER, closing_date TEXT,
  opening_id TEXT, opening_cents INTEGER, opening_date TEXT,
  rows_seen INTEGER NOT NULL,
  rows_new INTEGER NOT NULL DEFAULT 0,
  rows_dup INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unchecked' CHECK (status IN ('verified','unverified','unchecked')),
  gap_cents INTEGER,
  reconcile_note TEXT,
  UNIQUE (account_id, file_sha256)
);
CREATE TABLE IF NOT EXISTS txns (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  statement_id TEXT NOT NULL REFERENCES statements(id),
  date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  payee TEXT NOT NULL,
  memo TEXT NOT NULL,
  fitid TEXT,
  dedupe_key TEXT NOT NULL,
  row_key TEXT NOT NULL,
  desc_norm TEXT NOT NULL,
  UNIQUE (account_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS txns_account_date ON txns (account_id, date);
CREATE INDEX IF NOT EXISTS txns_account_row_key ON txns (account_id, row_key);
CREATE TABLE IF NOT EXISTS statement_txns (
  statement_id TEXT NOT NULL REFERENCES statements(id),
  ordinal INTEGER NOT NULL,
  txn_id TEXT NOT NULL REFERENCES txns(id),
  PRIMARY KEY (statement_id, ordinal)
);
`;

type Row = Record<string, SqlValue>;

function str(v: SqlValue | undefined): string {
  if (typeof v !== 'string') throw new Error(`Expected TEXT, got ${typeof v}`);
  return v;
}
function strOrNull(v: SqlValue | undefined): string | null {
  return v === null || v === undefined ? null : str(v);
}
function int(v: SqlValue | undefined): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  throw new Error(`Expected INTEGER, got ${typeof v}`);
}
function intOrNull(v: SqlValue | undefined): number | null {
  return v === null || v === undefined ? null : int(v);
}

function toAccount(r: Row): LedgerAccount {
  return {
    id: str(r.id),
    externalKey: str(r.external_key),
    type: strOrNull(r.type) as AccountType | null,
    seq: int(r.rowid),
  };
}

function toBalance(id: SqlValue | undefined, cents: SqlValue | undefined, date: SqlValue | undefined): LedgerBalance | null {
  const bid = strOrNull(id);
  return bid === null ? null : { id: bid, amountCents: int(cents), date: str(date) };
}

function toStatement(r: Row): LedgerStatement {
  return {
    id: str(r.id),
    accountId: str(r.account_id),
    fileName: str(r.file_name),
    fileSha256: str(r.file_sha256),
    format: str(r.format) as StatementFormat,
    periodStart: strOrNull(r.period_start),
    periodEnd: strOrNull(r.period_end),
    closing: toBalance(r.closing_id, r.closing_cents, r.closing_date),
    opening: toBalance(r.opening_id, r.opening_cents, r.opening_date),
    rowsSeen: int(r.rows_seen),
    rowsNew: int(r.rows_new),
    rowsDup: int(r.rows_dup),
    status: str(r.status) as LedgerStatement['status'],
    gapCents: intOrNull(r.gap_cents),
    reconcileNote: strOrNull(r.reconcile_note),
    seq: int(r.rowid),
  };
}

function toTxn(r: Row): LedgerTxn {
  return {
    id: str(r.id),
    accountId: str(r.account_id),
    statementId: str(r.statement_id),
    date: str(r.date),
    amountCents: int(r.amount_cents),
    payee: str(r.payee),
    memo: str(r.memo),
    fitid: strOrNull(r.fitid),
    dedupeKey: str(r.dedupe_key),
    rowKey: str(r.row_key),
    descNorm: str(r.desc_norm),
    seq: int(r.rowid),
  };
}

export interface SqliteLedgerStoreOptions {
  newId?: () => string;
}

export class SqliteLedgerStore implements LedgerStore {
  readonly db: DatabaseSync;
  private readonly newId: () => string;
  private queue: Promise<unknown> = Promise.resolve();

  /** `path` = file path or ':memory:'. */
  constructor(path: string, options: SqliteLedgerStoreOptions = {}) {
    this.db = new DatabaseSync(path);
    this.db.exec(SCHEMA);
    this.newId = options.newId ?? (() => uuidv7());
  }

  close(): void {
    this.db.close();
  }

  transaction<T>(fn: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      this.db.exec('BEGIN IMMEDIATE');
      let out: T;
      try {
        out = await fn();
        this.db.exec('COMMIT');
      } catch (err) {
        // Preserve the original error (fn's or COMMIT's): SQLite may already have rolled back
        // (e.g. COMMIT failed), so only ROLLBACK if a transaction is still open, and never let a
        // ROLLBACK failure mask the cause.
        if (this.db.isTransaction) {
          try {
            this.db.exec('ROLLBACK');
          } catch {
            /* original error wins */
          }
        }
        throw err;
      }
      return out;
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private get(sql: string, ...params: SqlValue[]): Row | undefined {
    return this.db.prepare(sql).get(...params);
  }
  private all(sql: string, ...params: SqlValue[]): Row[] {
    return this.db.prepare(sql).all(...params);
  }

  async getAccount(id: string): Promise<LedgerAccount | null> {
    const r = this.get('SELECT rowid, * FROM accounts WHERE id = ?', id);
    return r ? toAccount(r) : null;
  }

  async findAccountByKey(externalKey: string): Promise<LedgerAccount | null> {
    const r = this.get('SELECT rowid, * FROM accounts WHERE external_key = ?', externalKey);
    return r ? toAccount(r) : null;
  }

  async createAccount(input: NewAccount): Promise<LedgerAccount> {
    const id = this.newId();
    this.db
      .prepare('INSERT INTO accounts (id, external_key, type) VALUES (?, ?, ?)')
      .run(id, input.externalKey, input.type);
    return (await this.getAccount(id))!;
  }

  async setAccountType(id: string, type: AccountType | null): Promise<LedgerAccount> {
    const res = this.db.prepare('UPDATE accounts SET type = ? WHERE id = ?').run(type, id);
    if (Number(res.changes) === 0) throw new Error(`Unknown account ${id}`);
    return (await this.getAccount(id))!;
  }

  async listAccounts(): Promise<LedgerAccount[]> {
    return this.all('SELECT rowid, * FROM accounts ORDER BY rowid').map(toAccount);
  }

  async getStatement(id: string): Promise<LedgerStatement | null> {
    const r = this.get('SELECT rowid, * FROM statements WHERE id = ?', id);
    return r ? toStatement(r) : null;
  }

  async findStatementByFileHash(accountId: string, fileSha256: string): Promise<LedgerStatement | null> {
    const r = this.get(
      'SELECT rowid, * FROM statements WHERE account_id = ? AND file_sha256 = ?',
      accountId,
      fileSha256
    );
    return r ? toStatement(r) : null;
  }

  async insertStatement(input: NewStatement): Promise<LedgerStatement> {
    const id = this.newId();
    const closingId = input.closing ? this.newId() : null;
    const openingId = input.opening ? this.newId() : null;
    this.db
      .prepare(
        `INSERT INTO statements (id, account_id, file_name, file_sha256, format, period_start, period_end,
           closing_id, closing_cents, closing_date, opening_id, opening_cents, opening_date, rows_seen)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.accountId,
        input.fileName,
        input.fileSha256,
        input.format,
        input.periodStart,
        input.periodEnd,
        closingId,
        input.closing?.amountCents ?? null,
        input.closing?.date ?? null,
        openingId,
        input.opening?.amountCents ?? null,
        input.opening?.date ?? null,
        input.rowsSeen
      );
    return (await this.getStatement(id))!;
  }

  async updateStatement(id: string, patch: StatementPatch): Promise<LedgerStatement> {
    const sets: string[] = [];
    const vals: SqlValue[] = [];
    const add = (col: string, v: SqlValue | undefined): void => {
      if (v === undefined) return;
      sets.push(`${col} = ?`);
      vals.push(v);
    };
    add('rows_new', patch.rowsNew);
    add('rows_dup', patch.rowsDup);
    add('status', patch.status);
    add('gap_cents', patch.gapCents);
    add('reconcile_note', patch.reconcileNote);
    if (sets.length > 0) {
      const res = this.db.prepare(`UPDATE statements SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
      if (Number(res.changes) === 0) throw new Error(`Unknown statement ${id}`);
    }
    const s = await this.getStatement(id);
    if (!s) throw new Error(`Unknown statement ${id}`);
    return s;
  }

  async listStatements(accountId: string): Promise<LedgerStatement[]> {
    return this.all('SELECT rowid, * FROM statements WHERE account_id = ? ORDER BY rowid', accountId).map(
      toStatement
    );
  }

  async findTxnByKey(accountId: string, dedupeKey: string): Promise<LedgerTxn | null> {
    const r = this.get('SELECT rowid, * FROM txns WHERE account_id = ? AND dedupe_key = ?', accountId, dedupeKey);
    return r ? toTxn(r) : null;
  }

  async findTxnByRowKey(accountId: string, rowKey: string): Promise<LedgerTxn | null> {
    const r = this.get(
      'SELECT rowid, * FROM txns WHERE account_id = ? AND row_key = ? ORDER BY rowid LIMIT 1',
      accountId,
      rowKey
    );
    return r ? toTxn(r) : null;
  }

  async insertTxnIfAbsent(input: NewTxn): Promise<{ txn: LedgerTxn; inserted: boolean }> {
    const id = this.newId();
    const res = this.db
      .prepare(
        `INSERT INTO txns (id, account_id, statement_id, date, amount_cents, payee, memo, fitid, dedupe_key, row_key, desc_norm)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (account_id, dedupe_key) DO NOTHING`
      )
      .run(
        id,
        input.accountId,
        input.statementId,
        input.date,
        input.amountCents,
        input.payee,
        input.memo,
        input.fitid,
        input.dedupeKey,
        input.rowKey,
        input.descNorm
      );
    const txn = (await this.findTxnByKey(input.accountId, input.dedupeKey))!;
    return { txn, inserted: Number(res.changes) > 0 };
  }

  async listTxns(accountId: string, range: TxnRange = {}): Promise<LedgerTxn[]> {
    let sql = 'SELECT rowid, * FROM txns WHERE account_id = ?';
    const params: SqlValue[] = [accountId];
    if (range.after !== undefined) {
      sql += ' AND date > ?';
      params.push(range.after);
    }
    if (range.before !== undefined) {
      sql += ' AND date < ?';
      params.push(range.before);
    }
    return this.all(`${sql} ORDER BY date, rowid`, ...params).map(toTxn);
  }

  async linkStatementTxns(statementId: string, txnIds: readonly string[]): Promise<void> {
    // Parity with MemoryLedgerStore: unknown statement throws even when txnIds is empty
    // (unknown txn ids are rejected by the FOREIGN KEY on statement_txns.txn_id).
    if (!this.get('SELECT 1 FROM statements WHERE id = ?', statementId)) {
      throw new Error(`Unknown statement ${statementId}`);
    }
    const r = this.get('SELECT COALESCE(MAX(ordinal) + 1, 0) AS n FROM statement_txns WHERE statement_id = ?', statementId);
    let ordinal = int(r?.n);
    const stmt = this.db.prepare('INSERT INTO statement_txns (statement_id, ordinal, txn_id) VALUES (?, ?, ?)');
    for (const id of txnIds) {
      stmt.run(statementId, ordinal, id);
      ordinal += 1;
    }
  }

  async listStatementTxns(statementId: string): Promise<LedgerTxn[]> {
    return this.all(
      `SELECT t.rowid, t.* FROM statement_txns st JOIN txns t ON t.id = st.txn_id
       WHERE st.statement_id = ? ORDER BY st.ordinal`,
      statementId
    ).map(toTxn);
  }
}
