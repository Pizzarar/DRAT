// Block C end-to-end: import every fixture into a LedgerStore, dedupe + reconcile vs truth.json.
import { describe, expect, it } from 'vitest';
import {
  GAP_FORMULA,
  MemoryLedgerStore,
  importStatement,
  type ImportResult,
  type LedgerStore,
} from '../src/index.js';
import { SqliteLedgerStore } from '../cli/sqlite-store.js';
import {
  loadFixtures,
  shuffled,
  snapshotLedger,
  storeFactories,
  truth,
  truthAccountById,
  type FixtureFile,
} from './support/fixtures.js';

const files = loadFixtures();
const byName = new Map(files.map((f) => [f.meta.file, f]));

async function importAll(store: LedgerStore, list: readonly FixtureFile[]): Promise<ImportResult[]> {
  const out: ImportResult[] = [];
  for (const f of list) out.push(await importStatement(store, f.parsed, f.bytes, { fileName: f.meta.file }));
  return out;
}

async function ledgerAccountId(store: LedgerStore, truthAccountId: string): Promise<string> {
  const acct = await store.findAccountByKey(truthAccountById.get(truthAccountId)!.maskedId);
  if (!acct) throw new Error(`no ledger account for ${truthAccountId}`);
  return acct.id;
}

function withTrailingNewline(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length + 1);
  out.set(bytes);
  out[bytes.length] = 0x0a;
  return out;
}

for (const { name, make } of storeFactories) {
  describe(`importStatement over all fixtures: ${name}`, () => {
    it('lands exactly the truth txns per account (counts 307/26/375/54), legit duplicates both present', async () => {
      const store = make();
      const results = await importAll(store, files);
      expect(results.every((r) => !r.duplicateFile)).toBe(true);
      for (const r of results) expect(r.rowsNew + r.rowsDup).toBe(r.rowsSeen);

      const counts: Record<string, number> = {};
      for (const acct of truth.accounts) {
        const txns = await store.listTxns(await ledgerAccountId(store, acct.id));
        counts[acct.id] = txns.length;
        expect(txns.length, acct.id).toBe(acct.uniqueTxnCount);
        const key = (t: { date: string; amountCents: number; payee: string; fitid: string | null }) =>
          `${t.date}|${t.amountCents}|${t.payee}|${t.fitid ?? ''}`;
        const actual = txns.map((t) => key(t)).sort();
        const expected = truth.txns
          .filter((t) => t.accountId === acct.id)
          .map((t) => key({ ...t, payee: t.rawPayee }))
          .sort();
        expect(actual, acct.id).toEqual(expected);
      }
      expect(counts).toEqual({ chk: 307, sav: 26, cca: 375, ccb: 54 });
      // The cross-file multiset matching / near-match checks raise no false positives on the fixture set
      // (OFX and CSV months never overlap there).
      const dupKinds = results.flatMap((r) => r.reviewItems).filter((i) => i.kind === 'likely-duplicate' || i.kind === 'possible-duplicate');
      expect(dupKinds).toEqual([]);

      expect(truth.duplicates.length).toBeGreaterThan(0);
      for (const d of truth.duplicates) {
        const txns = await store.listTxns(await ledgerAccountId(store, d.accountId));
        const hits = txns.filter(
          (t) => t.date === d.date && t.amountCents === d.amountCents && t.payee === d.rawPayee
        );
        expect(hits.length, `${d.accountId} ${d.date} ${d.rawPayee}`).toBe(d.txnIds.length);
      }

      // Overlap file (Feb 15–Mar 15) is imported after Feb but before Mar (chronological by period end):
      // its Feb rows are dups, its Mar rows are new, and March then sees those same rows as dups.
      const overlapFile = 'chk_2026-02-15_2026-03-15.ofx';
      const inBoth = (other: string) =>
        truth.txns.filter((t) => t.files.includes(overlapFile) && t.files.includes(other)).length;
      const res = (file: string) => results[files.findIndex((f) => f.meta.file === file)]!;
      expect(inBoth('chk_2026-02.ofx') + inBoth('chk_2026-03.ofx')).toBe(byName.get(overlapFile)!.meta.txnCount);
      expect(res(overlapFile)).toMatchObject({ rowsDup: inBoth('chk_2026-02.ofx'), rowsNew: inBoth('chk_2026-03.ofx') });
      expect(res('chk_2026-03.ofx').rowsDup).toBe(inBoth('chk_2026-03.ofx'));
    });

    it('reconcile results match truth.statements for every file (sign: gap = closing − (opening + Σtxns))', async () => {
      const store = make();
      await importAll(store, files);
      for (const f of files) {
        const m = f.meta;
        const acctId = await ledgerAccountId(store, m.accountId);
        const s = (await store.listStatements(acctId)).find((x) => x.fileName === m.file)!;
        expect(s, m.file).toBeDefined();
        // 'unchecked' is not a failure: truth.reconciles == (status !== 'unverified').
        expect(s.status !== 'unverified', m.file).toBe(m.reconciles);
        expect(s.gapCents ?? 0, m.file).toBe(m.gapCents);
        if (m.chainIndex === 0 || !m.closingInFile) {
          expect(s.status, m.file).toBe('unchecked');
          expect(s.gapCents, m.file).toBeNull();
        } else {
          expect(s.gapCents, m.file).not.toBeNull();
          expect(s.status, m.file).toBe(m.reconciles ? 'verified' : 'unverified');
        }
        if (m.format === 'csv-dialect2') expect(s.opening?.amountCents, m.file).toBe(m.openingCents);
        expect(s.reconcileNote, m.file).toBeTruthy();
      }
      const bad = truth.statements.filter((m) => !m.reconciles);
      expect(bad.map((m) => [m.file, m.gapCents])).toEqual([['chk_2026-04.ofx', -1500]]);
    });

    it('surfaces the bad statement as unverified with a derived gap + review item; unchecked items say why', async () => {
      const store = make();
      const results = await importAll(store, files);
      const r = results[files.findIndex((f) => f.meta.file === 'chk_2026-04.ofx')]!;
      expect(r.status).toBe('unverified');
      expect(r.gap?.value).toBe(-1500);
      expect(r.gap?.source).toBe('derived');
      expect(r.gap?.math.formula).toBe(GAP_FORMULA);
      expect(r.gap?.math.inputs.map((i) => i.value)).toEqual([457715, 511059, 457715 - 511059 + 1500]);
      const s = await store.getStatement(r.batchId);
      expect(r.gap?.from).toContainEqual({ kind: 'statement', id: r.batchId });
      expect(r.gap?.from).toContainEqual({ kind: 'balance', id: s!.closing!.id });
      expect(r.reviewItems).toHaveLength(1);
      expect(r.reviewItems[0]).toMatchObject({ kind: 'reconcile-unverified', statementId: r.batchId, fileName: 'chk_2026-04.ofx' });
      expect(r.reviewItems[0]!.gap?.value).toBe(-1500);

      const first = results[files.findIndex((f) => f.meta.file === 'chk_2025-11.ofx')]!;
      expect(first.status).toBe('unchecked');
      expect(first.reviewItems[0]?.message).toMatch(/first statement/);
      const noClosing = results[files.findIndex((f) => f.meta.file === 'sav_2026-07.csv')]!;
      expect(noClosing.reviewItems[0]?.message).toMatch(/no closing balance/);
      const overlap = results[files.findIndex((f) => f.meta.kind === 'overlap')]!;
      expect(overlap.status).toBe('verified');
      expect(overlap.gap?.value).toBe(0);
      expect(overlap.gap?.math.inputs[1]?.value).toBe(byName.get('chk_2026-02-15_2026-03-15.ofx')!.meta.openingCents);
    });

    it('re-importing every file adds 0 rows: same bytes = no-op batch; changed bytes = row-level dedupe', async () => {
      const store = make();
      await importAll(store, files);
      const before = await snapshotLedger(store, { counts: true });

      const again = await importAll(store, files);
      expect(again.every((r) => r.duplicateFile && r.rowsNew === 0)).toBe(true);
      expect(await snapshotLedger(store, { counts: true })).toEqual(before);

      let newRows = 0;
      for (const f of files) {
        const r = await importStatement(store, f.parsed, withTrailingNewline(f.bytes), { fileName: `re-${f.meta.file}` });
        expect(r.duplicateFile, f.meta.file).toBe(false);
        expect(r.rowsDup, f.meta.file).toBe(f.parsed.txns.length);
        newRows += r.rowsNew;
      }
      expect(newRows).toBe(0);
      for (const acct of truth.accounts) {
        expect((await store.listTxns(await ledgerAccountId(store, acct.id))).length).toBe(acct.uniqueTxnCount);
      }
    });

    it('reversed and shuffled import orders produce the same final ledger (txns, statuses, gaps)', async () => {
      const base = make();
      await importAll(base, files);
      const expected = await snapshotLedger(base, { counts: false });
      for (const order of [[...files].reverse(), shuffled(files, 1), shuffled(files, 42), shuffled(files, 2026)]) {
        const store = make();
        await importAll(store, order);
        expect(await snapshotLedger(store, { counts: false })).toEqual(expected);
      }
    });

    it('a missing predecessor or an early overlap file never produces a false gap', async () => {
      const store = make();
      const pick = (n: string) => byName.get(n)!;
      await importAll(store, [pick('chk_2026-01.ofx'), pick('chk_2026-03.ofx')]);
      const r = await importStatement(store, pick('chk_2026-02-15_2026-03-15.ofx').parsed, pick('chk_2026-02-15_2026-03-15.ofx').bytes, {
        fileName: 'chk_2026-02-15_2026-03-15.ofx',
      });
      expect(r.status).toBe('unchecked');
      const acct = await ledgerAccountId(store, 'chk');
      const status = async (file: string) => (await store.listStatements(acct)).find((s) => s.fileName === file)!;
      // Overlap is in the chain for now (Feb missing); March overlaps it → off-chain, but no anchor covers it yet.
      expect((await status('chk_2026-03.ofx')).status).not.toBe('unverified');

      const feb = await importStatement(store, pick('chk_2026-02.ofx').parsed, pick('chk_2026-02.ofx').bytes, { fileName: 'chk_2026-02.ofx' });
      expect(feb.status).toBe('verified');
      expect((await status('chk_2026-03.ofx')).status).toBe('verified');
      expect((await status('chk_2026-02-15_2026-03-15.ofx')).status).toBe('verified');
      // Statuses that changed because of this import are reported (verified → no item).
      expect(feb.reviewItems).toEqual([]);
    });

    it('a CSV with a running balance column reconciles alone via its derived opening', async () => {
      const store = make();
      const f = byName.get('chk_2026-08.csv')!;
      const r = await importStatement(store, f.parsed, f.bytes, { fileName: f.meta.file });
      expect(r.status).toBe('verified');
      expect(r.gap?.value).toBe(0);
      expect(r.gap?.math.inputs[1]).toMatchObject({ source: 'derived', value: f.meta.openingCents });
    });

    it('rolls back the whole file when a write fails mid-import', async () => {
      const store = make();
      const f = byName.get('chk_2025-11.ofx')!;
      const failing = new Proxy(store, {
        get(target, prop, receiver) {
          if (prop === 'linkStatementTxns') {
            return async () => {
              throw new Error('disk full');
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      await expect(importStatement(failing, f.parsed, f.bytes, { fileName: f.meta.file })).rejects.toThrow('disk full');
      expect(await store.listAccounts()).toEqual([]);
      const ok = await importStatement(store, f.parsed, f.bytes, { fileName: f.meta.file });
      expect(ok.rowsNew).toBe(f.meta.txnCount);
    });
  });
}

describe('Memory vs Sqlite store parity', () => {
  it('same import sequence → identical results and ledgers', async () => {
    const mem = new MemoryLedgerStore();
    const sql = new SqliteLedgerStore(':memory:');
    const order = [...files, ...shuffled(files, 7)];
    const strip = (r: ImportResult) => ({
      status: r.status,
      duplicateFile: r.duplicateFile,
      rowsSeen: r.rowsSeen,
      rowsNew: r.rowsNew,
      rowsDup: r.rowsDup,
      gap: r.gap?.value ?? null,
      reviewItems: r.reviewItems.map((i) => [i.kind, i.fileName, i.message, i.gap?.value ?? null]),
    });
    const a = (await importAll(mem, order)).map(strip);
    const b = (await importAll(sql, order)).map(strip);
    expect(b).toEqual(a);
    expect(await snapshotLedger(sql, { counts: true })).toEqual(await snapshotLedger(mem, { counts: true }));
    sql.close();
  });
});
