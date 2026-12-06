// LedgerStore contract tests, run against MemoryLedgerStore and SqliteLedgerStore.
import { describe, expect, it } from 'vitest';
import type { LedgerStore, NewTxn } from '../src/index.js';
import { SqliteLedgerStore } from '../cli/sqlite-store.js';
import { storeFactories } from './support/fixtures.js';

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function seed(store: LedgerStore) {
  const acct = await store.createAccount({ externalKey: 'ACCT-1', type: 'checking' });
  const stmt = await store.insertStatement({
    accountId: acct.id,
    fileName: 'a.ofx',
    fileSha256: 'aa',
    format: 'ofx',
    periodStart: '2026-01-01',
    periodEnd: '2026-01-31',
    closing: { amountCents: 1000, date: '2026-01-31' },
    opening: null,
    rowsSeen: 2,
  });
  return { acct, stmt };
}

function txnInput(accountId: string, statementId: string, over: Partial<NewTxn> = {}): NewTxn {
  const dedupeKey = over.dedupeKey ?? 'row:1';
  return {
    rowKey: dedupeKey.startsWith('row:') ? dedupeKey : `row:of-${dedupeKey}`,
    accountId,
    statementId,
    date: '2026-01-05',
    amountCents: -500,
    payee: 'COFFEE',
    memo: '',
    fitid: null,
    dedupeKey: 'row:1',
    descNorm: 'COFFEE',
    ...over,
  };
}

for (const { name, make } of storeFactories) {
  describe(`LedgerStore contract: ${name}`, () => {
    it('mints UUIDv7 ids and finds accounts by external key; external key is unique', async () => {
      const store = make();
      const { acct, stmt } = await seed(store);
      expect(acct.id).toMatch(UUID_V7);
      expect(stmt.id).toMatch(UUID_V7);
      expect(stmt.closing?.id).toMatch(UUID_V7);
      expect(stmt.opening).toBeNull();
      expect(stmt.status).toBe('unchecked');
      expect(stmt.gapCents).toBeNull();
      expect([stmt.rowsNew, stmt.rowsDup]).toEqual([0, 0]);
      expect(await store.findAccountByKey('ACCT-1')).toEqual(acct);
      expect(await store.getAccount(acct.id)).toEqual(acct);
      expect(await store.findAccountByKey('nope')).toBeNull();
      await expect(store.createAccount({ externalKey: 'ACCT-1', type: null })).rejects.toThrow();
      expect(await store.listAccounts()).toEqual([acct]);
      expect(await store.setAccountType(acct.id, 'savings')).toEqual({ ...acct, type: 'savings' });
      await expect(store.setAccountType('missing', null)).rejects.toThrow();
    });

    it('enforces unique (accountId, fileSha256) for statements', async () => {
      const store = make();
      const { acct, stmt } = await seed(store);
      expect(await store.findStatementByFileHash(acct.id, 'aa')).toEqual(stmt);
      const dupe = { ...stmt, accountId: acct.id, closing: null, opening: null };
      await expect(store.insertStatement(dupe)).rejects.toThrow();
      const other = await store.createAccount({ externalKey: 'ACCT-2', type: null });
      const s2 = await store.insertStatement({ ...dupe, accountId: other.id });
      expect(s2.accountId).toBe(other.id);
      expect(await store.listStatements(acct.id)).toEqual([stmt]);
    });

    it('enforces unique (accountId, dedupeKey): insertTxnIfAbsent returns the stored row', async () => {
      const store = make();
      const { acct, stmt } = await seed(store);
      const a = await store.insertTxnIfAbsent(txnInput(acct.id, stmt.id));
      expect(a.inserted).toBe(true);
      expect(a.txn.id).toMatch(UUID_V7);
      const b = await store.insertTxnIfAbsent(txnInput(acct.id, stmt.id, { payee: 'DIFFERENT' }));
      expect(b.inserted).toBe(false);
      expect(b.txn).toEqual(a.txn);
      expect(await store.findTxnByKey(acct.id, 'row:1')).toEqual(a.txn);

      const other = await store.createAccount({ externalKey: 'ACCT-2', type: null });
      const s2 = await store.insertStatement({
        accountId: other.id,
        fileName: 'b.csv',
        fileSha256: 'bb',
        format: 'csv',
        periodStart: null,
        periodEnd: null,
        closing: null,
        opening: { amountCents: 5, date: '2026-01-01' },
        rowsSeen: 1,
      });
      expect(s2.opening?.amountCents).toBe(5);
      const c = await store.insertTxnIfAbsent(txnInput(other.id, s2.id));
      expect(c.inserted).toBe(true);
      expect(c.txn.id).not.toBe(a.txn.id);
    });

    it('lists txns by (date, insertion order) with exclusive date bounds', async () => {
      const store = make();
      const { acct, stmt } = await seed(store);
      const mk = (dedupeKey: string, date: string) =>
        store.insertTxnIfAbsent(txnInput(acct.id, stmt.id, { dedupeKey, date }));
      const t3 = (await mk('k3', '2026-01-20')).txn;
      const t1 = (await mk('k1', '2026-01-05')).txn;
      const t2 = (await mk('k2', '2026-01-05')).txn;
      const t4 = (await mk('k4', '2026-01-31')).txn;
      expect((await store.listTxns(acct.id)).map((t) => t.id)).toEqual([t1.id, t2.id, t3.id, t4.id]);
      expect(
        (await store.listTxns(acct.id, { after: '2026-01-05', before: '2026-01-31' })).map((t) => t.id)
      ).toEqual([t3.id]);
    });

    it('links statement txns in file order, repeats allowed, appending', async () => {
      const store = make();
      const { acct, stmt } = await seed(store);
      const a = (await store.insertTxnIfAbsent(txnInput(acct.id, stmt.id, { dedupeKey: 'a' }))).txn;
      const b = (await store.insertTxnIfAbsent(txnInput(acct.id, stmt.id, { dedupeKey: 'b' }))).txn;
      await store.linkStatementTxns(stmt.id, [b.id, a.id]);
      await store.linkStatementTxns(stmt.id, [b.id]);
      expect((await store.listStatementTxns(stmt.id)).map((t) => t.id)).toEqual([b.id, a.id, b.id]);
    });

    it('patches statements; unknown ids throw', async () => {
      const store = make();
      const { stmt } = await seed(store);
      const s = await store.updateStatement(stmt.id, {
        rowsNew: 2,
        rowsDup: 1,
        status: 'unverified',
        gapCents: -1500,
        reconcileNote: 'x',
      });
      expect(s).toEqual({ ...stmt, rowsNew: 2, rowsDup: 1, status: 'unverified', gapCents: -1500, reconcileNote: 'x' });
      expect(await store.getStatement(stmt.id)).toEqual(s);
      const back = await store.updateStatement(stmt.id, { gapCents: null });
      expect(back.gapCents).toBeNull();
      await expect(store.updateStatement('missing', { status: 'verified' })).rejects.toThrow();
      await expect(store.linkStatementTxns(stmt.id, ['missing'])).rejects.toThrow();
      // Parity (review L2): unknown statement throws even with no txns, in both stores.
      await expect(store.linkStatementTxns('missing', [])).rejects.toThrow('Unknown statement missing');
      await expect(store.listStatementTxns('missing')).resolves.toEqual([]);
    });

    it('finds txns by secondary rowKey: earliest insert wins, per account, not unique, rolled back with the transaction', async () => {
      const store = make();
      const { acct, stmt } = await seed(store);
      expect(await store.findTxnByRowKey(acct.id, 'row:x')).toBeNull();
      const a = (await store.insertTxnIfAbsent(txnInput(acct.id, stmt.id, { dedupeKey: 'fitid:A', rowKey: 'row:x' }))).txn;
      const b = await store.insertTxnIfAbsent(txnInput(acct.id, stmt.id, { dedupeKey: 'fitid:B', rowKey: 'row:x' }));
      expect(a.rowKey).toBe('row:x');
      expect(b.inserted).toBe(true);
      expect(await store.findTxnByRowKey(acct.id, 'row:x')).toEqual(a);
      const other = await store.createAccount({ externalKey: 'ACCT-2', type: null });
      expect(await store.findTxnByRowKey(other.id, 'row:x')).toBeNull();
      await expect(
        store.transaction(async () => {
          await store.insertTxnIfAbsent(txnInput(acct.id, stmt.id, { dedupeKey: 'fitid:C', rowKey: 'row:y' }));
          throw new Error('boom');
        })
      ).rejects.toThrow('boom');
      expect(await store.findTxnByRowKey(acct.id, 'row:y')).toBeNull();
    });

    it('rolls back every write when a transaction throws, and serializes transactions', async () => {
      const store = make();
      const { acct, stmt } = await seed(store);
      await expect(
        store.transaction(async () => {
          await store.insertTxnIfAbsent(txnInput(acct.id, stmt.id));
          await store.updateStatement(stmt.id, { status: 'verified' });
          await store.createAccount({ externalKey: 'ACCT-X', type: null });
          throw new Error('boom');
        })
      ).rejects.toThrow('boom');
      expect(await store.listTxns(acct.id)).toEqual([]);
      expect((await store.getStatement(stmt.id))?.status).toBe('unchecked');
      expect(await store.findAccountByKey('ACCT-X')).toBeNull();

      const order: string[] = [];
      await Promise.all([
        store.transaction(async () => {
          order.push('a1');
          for (let i = 0; i < 10; i++) await Promise.resolve();
          order.push('a2');
        }),
        store.transaction(async () => {
          order.push('b1');
        }),
      ]);
      expect(order).toEqual(['a1', 'a2', 'b1']);
    });
  });
}

describe('SqliteLedgerStore transaction error handling (review L2)', () => {
  it('a failing COMMIT surfaces its own error and rolls back (deferred FK violation)', async () => {
    const store = new SqliteLedgerStore(':memory:');
    const { acct } = await seed(store);
    await expect(
      store.transaction(async () => {
        store.db.exec('PRAGMA defer_foreign_keys = ON');
        await store.insertTxnIfAbsent(txnInput(acct.id, 'no-such-statement'));
      })
    ).rejects.toThrow(/FOREIGN KEY/);
    expect(store.db.isTransaction).toBe(false);
    expect(await store.listTxns(acct.id)).toEqual([]);
    // Store still usable.
    await store.transaction(async () => {
      await store.createAccount({ externalKey: 'after', type: null });
    });
    expect(await store.findAccountByKey('after')).not.toBeNull();
    store.close();
  });

  it('COMMIT failing after SQLite already rolled back is not masked by a ROLLBACK error', async () => {
    const store = new SqliteLedgerStore(':memory:');
    await expect(
      store.transaction(async () => {
        await store.createAccount({ externalKey: 'gone', type: null });
        store.db.exec('ROLLBACK'); // simulate SQLite auto-rollback before COMMIT
      })
    ).rejects.toThrow(/cannot commit/);
    expect(await store.findAccountByKey('gone')).toBeNull();
    store.close();
  });
});
