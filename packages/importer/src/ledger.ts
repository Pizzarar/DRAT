// LedgerStore: storage contract for accounts, import batches (statements) and raw txns.
//
// WORKAROUND until @core-2 ships its storage API + facts schema (M0). This interface and the
// in-memory implementation below stand in for it; the CLI/tests also get a node:sqlite store in
// packages/importer/cli/sqlite-store.ts. Follow-ups:
//   - IMPORT-STORE-SWAP: replace these stores with the @core-2 storage API.
//   - IMPORT-SCHEMA-ADAPT: adapt ledger-types.ts to the published @core-2 facts schema.
//
// Platform-free: no node:* imports. IDs are UUIDv7 minted at insert (parsers stay deterministic).
// Invariant: (accountId, dedupeKey) is unique for txns; (accountId, fileSha256) is unique for statements.
// (accountId, rowKey) is indexed but not unique (secondary dedupe key, see importer.ts).
import { uuidv7 } from './id.js';
import type { AccountType } from './types.js';
import type {
  LedgerAccount,
  LedgerBalance,
  LedgerStatement,
  LedgerTxn,
  NewAccount,
  NewStatement,
  NewTxn,
  StatementPatch,
  TxnRange,
} from './ledger-types.js';

export type * from './ledger-types.js';

export interface LedgerStore {
  /**
   * Run `fn` atomically: on throw, every write made inside is rolled back. Calls are serialized,
   * so concurrent imports never interleave. Not re-entrant (do not nest).
   */
  transaction<T>(fn: () => Promise<T>): Promise<T>;

  getAccount(id: string): Promise<LedgerAccount | null>;
  findAccountByKey(externalKey: string): Promise<LedgerAccount | null>;
  createAccount(input: NewAccount): Promise<LedgerAccount>;
  /** Set the account type (used to backfill when a CSV created the account before an OFX named its type). */
  setAccountType(id: string, type: AccountType | null): Promise<LedgerAccount>;
  /** Sorted by insertion order. */
  listAccounts(): Promise<LedgerAccount[]>;

  getStatement(id: string): Promise<LedgerStatement | null>;
  findStatementByFileHash(accountId: string, fileSha256: string): Promise<LedgerStatement | null>;
  /** Throws if (accountId, fileSha256) already exists. Status starts 'unchecked', counts 0. */
  insertStatement(input: NewStatement): Promise<LedgerStatement>;
  updateStatement(id: string, patch: StatementPatch): Promise<LedgerStatement>;
  /** Sorted by insertion order. */
  listStatements(accountId: string): Promise<LedgerStatement[]>;

  findTxnByKey(accountId: string, dedupeKey: string): Promise<LedgerTxn | null>;
  /** Earliest-inserted txn with this secondary row key, or null. */
  findTxnByRowKey(accountId: string, rowKey: string): Promise<LedgerTxn | null>;
  /** Insert unless (accountId, dedupeKey) exists; returns the stored row either way. */
  insertTxnIfAbsent(input: NewTxn): Promise<{ txn: LedgerTxn; inserted: boolean }>;
  /** Sorted by (date, insertion order). */
  listTxns(accountId: string, range?: TxnRange): Promise<LedgerTxn[]>;

  /** Record which ledger txns a statement file contained, in file order (dups included). */
  linkStatementTxns(statementId: string, txnIds: readonly string[]): Promise<void>;
  /** The statement's txns in file order (a txn may repeat if the file repeated it). */
  listStatementTxns(statementId: string): Promise<LedgerTxn[]>;
}

export interface MemoryLedgerStoreOptions {
  /** ID factory (default uuidv7). */
  newId?: () => string;
}

interface MemoryState {
  accounts: Map<string, LedgerAccount>;
  statements: Map<string, LedgerStatement>;
  txns: Map<string, LedgerTxn>;
  txnByKey: Map<string, string>;
  /** First-inserted txn id per (accountId, rowKey). */
  txnByRowKey: Map<string, string>;
  statementTxns: Map<string, readonly string[]>;
  seq: number;
}

function cloneState(s: MemoryState): MemoryState {
  // Records are immutable (always replaced, never mutated), so shallow map copies suffice.
  return {
    accounts: new Map(s.accounts),
    statements: new Map(s.statements),
    txns: new Map(s.txns),
    txnByKey: new Map(s.txnByKey),
    txnByRowKey: new Map(s.txnByRowKey),
    statementTxns: new Map(s.statementTxns),
    seq: s.seq,
  };
}

function txnKey(accountId: string, dedupeKey: string): string {
  return `${accountId}\u0000${dedupeKey}`;
}

/** In-memory LedgerStore (core default on device until @core-2 storage lands). */
export class MemoryLedgerStore implements LedgerStore {
  private state: MemoryState = {
    accounts: new Map(),
    statements: new Map(),
    txns: new Map(),
    txnByKey: new Map(),
    txnByRowKey: new Map(),
    statementTxns: new Map(),
    seq: 0,
  };
  private readonly newId: () => string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: MemoryLedgerStoreOptions = {}) {
    this.newId = options.newId ?? (() => uuidv7());
  }

  transaction<T>(fn: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const snapshot = cloneState(this.state);
      try {
        return await fn();
      } catch (err) {
        this.state = snapshot;
        throw err;
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private nextSeq(): number {
    this.state.seq += 1;
    return this.state.seq;
  }

  async getAccount(id: string): Promise<LedgerAccount | null> {
    return this.state.accounts.get(id) ?? null;
  }

  async findAccountByKey(externalKey: string): Promise<LedgerAccount | null> {
    for (const a of this.state.accounts.values()) {
      if (a.externalKey === externalKey) return a;
    }
    return null;
  }

  async createAccount(input: NewAccount): Promise<LedgerAccount> {
    if (await this.findAccountByKey(input.externalKey)) {
      throw new Error(`Account already exists for key ${input.externalKey}`);
    }
    const acct: LedgerAccount = {
      id: this.newId(),
      externalKey: input.externalKey,
      type: input.type,
      seq: this.nextSeq(),
    };
    this.state.accounts.set(acct.id, acct);
    return acct;
  }

  async setAccountType(id: string, type: AccountType | null): Promise<LedgerAccount> {
    const cur = this.state.accounts.get(id);
    if (!cur) throw new Error(`Unknown account ${id}`);
    const next: LedgerAccount = { ...cur, type };
    this.state.accounts.set(id, next);
    return next;
  }

  async listAccounts(): Promise<LedgerAccount[]> {
    return [...this.state.accounts.values()].sort((a, b) => a.seq - b.seq);
  }

  async getStatement(id: string): Promise<LedgerStatement | null> {
    return this.state.statements.get(id) ?? null;
  }

  async findStatementByFileHash(
    accountId: string,
    fileSha256: string
  ): Promise<LedgerStatement | null> {
    for (const s of this.state.statements.values()) {
      if (s.accountId === accountId && s.fileSha256 === fileSha256) return s;
    }
    return null;
  }

  async insertStatement(input: NewStatement): Promise<LedgerStatement> {
    if (!this.state.accounts.has(input.accountId)) {
      throw new Error(`Unknown account ${input.accountId}`);
    }
    if (await this.findStatementByFileHash(input.accountId, input.fileSha256)) {
      throw new Error(`Statement file already imported for account ${input.accountId}`);
    }
    const balance = (b: { amountCents: number; date: string } | null): LedgerBalance | null =>
      b === null ? null : { id: this.newId(), amountCents: b.amountCents, date: b.date };
    const stmt: LedgerStatement = {
      id: this.newId(),
      accountId: input.accountId,
      fileName: input.fileName,
      fileSha256: input.fileSha256,
      format: input.format,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      closing: balance(input.closing),
      opening: balance(input.opening),
      rowsSeen: input.rowsSeen,
      rowsNew: 0,
      rowsDup: 0,
      status: 'unchecked',
      gapCents: null,
      reconcileNote: null,
      seq: this.nextSeq(),
    };
    this.state.statements.set(stmt.id, stmt);
    return stmt;
  }

  async updateStatement(id: string, patch: StatementPatch): Promise<LedgerStatement> {
    const cur = this.state.statements.get(id);
    if (!cur) throw new Error(`Unknown statement ${id}`);
    const next: LedgerStatement = { ...cur };
    if (patch.rowsNew !== undefined) next.rowsNew = patch.rowsNew;
    if (patch.rowsDup !== undefined) next.rowsDup = patch.rowsDup;
    if (patch.status !== undefined) next.status = patch.status;
    if (patch.gapCents !== undefined) next.gapCents = patch.gapCents;
    if (patch.reconcileNote !== undefined) next.reconcileNote = patch.reconcileNote;
    this.state.statements.set(id, next);
    return next;
  }

  async listStatements(accountId: string): Promise<LedgerStatement[]> {
    return [...this.state.statements.values()]
      .filter((s) => s.accountId === accountId)
      .sort((a, b) => a.seq - b.seq);
  }

  async findTxnByKey(accountId: string, dedupeKey: string): Promise<LedgerTxn | null> {
    const id = this.state.txnByKey.get(txnKey(accountId, dedupeKey));
    return id === undefined ? null : (this.state.txns.get(id) ?? null);
  }

  async findTxnByRowKey(accountId: string, rowKey: string): Promise<LedgerTxn | null> {
    const id = this.state.txnByRowKey.get(txnKey(accountId, rowKey));
    return id === undefined ? null : (this.state.txns.get(id) ?? null);
  }

  async insertTxnIfAbsent(input: NewTxn): Promise<{ txn: LedgerTxn; inserted: boolean }> {
    const existing = await this.findTxnByKey(input.accountId, input.dedupeKey);
    if (existing) return { txn: existing, inserted: false };
    if (!this.state.statements.has(input.statementId)) {
      throw new Error(`Unknown statement ${input.statementId}`);
    }
    const txn: LedgerTxn = { id: this.newId(), ...input, seq: this.nextSeq() };
    this.state.txns.set(txn.id, txn);
    this.state.txnByKey.set(txnKey(input.accountId, input.dedupeKey), txn.id);
    const rk = txnKey(input.accountId, input.rowKey);
    if (!this.state.txnByRowKey.has(rk)) this.state.txnByRowKey.set(rk, txn.id);
    return { txn, inserted: true };
  }

  async listTxns(accountId: string, range: TxnRange = {}): Promise<LedgerTxn[]> {
    return [...this.state.txns.values()]
      .filter(
        (t) =>
          t.accountId === accountId &&
          (range.after === undefined || t.date > range.after) &&
          (range.before === undefined || t.date < range.before)
      )
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq));
  }

  async linkStatementTxns(statementId: string, txnIds: readonly string[]): Promise<void> {
    if (!this.state.statements.has(statementId)) {
      throw new Error(`Unknown statement ${statementId}`);
    }
    for (const id of txnIds) {
      if (!this.state.txns.has(id)) throw new Error(`Unknown txn ${id}`);
    }
    const prev = this.state.statementTxns.get(statementId) ?? [];
    this.state.statementTxns.set(statementId, [...prev, ...txnIds]);
  }

  async listStatementTxns(statementId: string): Promise<LedgerTxn[]> {
    const ids = this.state.statementTxns.get(statementId) ?? [];
    return ids.map((id) => this.state.txns.get(id)!);
  }
}
