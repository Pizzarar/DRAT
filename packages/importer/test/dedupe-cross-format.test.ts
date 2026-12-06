// Review M1 (cross-format + reissued-FITID doubling), C2 H1/M1 (multiset matching), L1 (identical-period re-export) and
// multi-statement OFX import, run against both LedgerStores.
import { describe, expect, it } from 'vitest';
import {
  importStatement,
  importStatements,
  parseStatement,
  type ImportResult,
  type LedgerStore,
  type ParsedStatement,
} from '../src/index.js';
import { loadFixtures, storeFactories } from './support/fixtures.js';

interface Row {
  date: string;
  cents: number;
  name: string;
  fitid?: string;
}

const compact = (iso: string): string => iso.replaceAll('-', '');
const money = (cents: number): string => (cents / 100).toFixed(2);

function ofxDoc(acct: string, start: string, end: string, rows: readonly Row[], closingCents: number, type = 'CHECKING'): string {
  const trns = rows
    .map(
      (r) =>
        `<STMTTRN><TRNTYPE>${r.cents < 0 ? 'DEBIT' : 'CREDIT'}<DTPOSTED>${compact(r.date)}<TRNAMT>${money(r.cents)}<FITID>${r.fitid ?? ''}<NAME>${r.name}</STMTTRN>`
    )
    .join('\n');
  return `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD
<BANKACCTFROM><ACCTID>${acct}<ACCTTYPE>${type}</BANKACCTFROM>
<BANKTRANLIST><DTSTART>${compact(start)}<DTEND>${compact(end)}
${trns}
</BANKTRANLIST>
<LEDGERBAL><BALAMT>${money(closingCents)}<DTASOF>${compact(end)}</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>
`;
}

/** Debit/credit CSV with a running balance column ending at closingCents (rows in date order). */
function csvDoc(rows: readonly Row[], closingCents: number): string {
  let bal = closingCents - rows.reduce((s, r) => s + r.cents, 0);
  const q = (s: string): string => (/[",]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const lines = ['Date,Description,Debit,Credit,Balance'];
  for (const r of rows) {
    bal += r.cents;
    lines.push(`${r.date},${q(r.name)},${r.cents < 0 ? money(-r.cents) : ''},${r.cents > 0 ? money(r.cents) : ''},${money(bal)}`);
  }
  return `${lines.join('\n')}\n`;
}

function parseOne(doc: string, fileName: string, accountId?: string): ParsedStatement {
  const res = parseStatement(doc, { fileName, ...(accountId !== undefined ? { accountId } : {}) });
  if (res.kind !== 'parsed') throw new Error(`${fileName}: needs mapping`);
  expect(res.statements).toHaveLength(1);
  return res.statements[0]!;
}

async function imp(store: LedgerStore, doc: string, fileName: string, accountId?: string): Promise<ImportResult> {
  return importStatement(store, parseOne(doc, fileName, accountId), doc, { fileName });
}

async function ledger(store: LedgerStore, key = 'CHK9') {
  const acct = (await store.findAccountByKey(key))!;
  return store.listTxns(acct.id);
}

const dupItems = (r: ImportResult, kind: 'likely-duplicate' | 'possible-duplicate') =>
  r.reviewItems.filter((i) => i.kind === kind);

// One window, 6 rows incl. two legit identical same-day charges.
const WINDOW: Row[] = [
  { date: '2026-01-03', cents: -450, name: 'BLUE FERN CAFE', fitid: 'F-1' },
  { date: '2026-01-03', cents: -450, name: 'BLUE FERN CAFE', fitid: 'F-2' },
  { date: '2026-01-07', cents: 250000, name: 'ACME PAYROLL', fitid: 'F-3' },
  { date: '2026-01-12', cents: -14366, name: 'GREENLEAF MARKET #4472 SEATTLE WA', fitid: 'F-4' },
  { date: '2026-01-20', cents: -145000, name: 'MAPLEWOOD PROPERTIES RENT', fitid: 'F-5' },
  { date: '2026-01-28', cents: -1599, name: 'STREAMFLIX', fitid: 'F-6' },
];
const CLOSE = 100000;
const OFX = ofxDoc('CHK9', '2026-01-01', '2026-01-31', WINDOW, CLOSE);
// The CSV export of the same window: no FITIDs, bank formats the store number differently.
const CSV = csvDoc(
  WINDOW.map((r) => ({ date: r.date, cents: r.cents, name: r.name.replace('#4472', '# 4472') })),
  CLOSE
);

for (const { name, make } of storeFactories) {
  describe(`cross-file duplicate matching (review M1): ${name}`, () => {
    it('OFX then CSV of the same window → 0 new, every row a likely-duplicate review item', async () => {
      const store = make();
      const a = await imp(store, OFX, 'jan.ofx');
      expect(a.rowsNew).toBe(6);
      const b = await imp(store, CSV, 'jan.csv', 'CHK9');
      expect(b).toMatchObject({ rowsNew: 0, rowsDup: 6, duplicateFile: false });
      expect(await ledger(store)).toHaveLength(6);
      const items = dupItems(b, 'likely-duplicate');
      expect(items).toHaveLength(6);
      const ids = new Set((await ledger(store)).map((t) => t.id));
      for (const i of items) {
        expect(ids.has(i.matchedTxnId!)).toBe(true);
        expect(i.txn).toMatchObject({ accountId: b.accountId });
        expect(i.txn!.id).toBeUndefined(); // skipped, not inserted
        expect(i.reason).toMatch(/row hash/);
        expect(i.statementId).toBe(b.batchId);
      }
      // Each existing txn matched exactly once (the two identical charges map to distinct txns).
      expect(new Set(items.map((i) => i.matchedTxnId)).size).toBe(6);
      expect(dupItems(b, 'possible-duplicate')).toEqual([]);
      // The CSV statement links the matched txns, so it reconciles against them (no false gap).
      expect(b.status).not.toBe('unverified');
      expect(b.status).not.toBe('verified'); // review C2 M1: likely-duplicate skips cap the status
      const s = (await store.getStatement(b.batchId))!;
      expect(s.rowsDup).toBe(6);
      expect(s.rowsLikelyDup).toBe(6);
      expect((await store.listStatementTxns(b.batchId)).map((t) => t.id).sort()).toEqual([...ids].sort());
    });

    it('CSV then OFX of the same window → 0 new', async () => {
      const store = make();
      expect((await imp(store, CSV, 'jan.csv', 'CHK9')).rowsNew).toBe(6);
      const b = await imp(store, OFX, 'jan.ofx');
      expect(b).toMatchObject({ rowsNew: 0, rowsDup: 6 });
      expect(dupItems(b, 'likely-duplicate')).toHaveLength(6);
      expect(await ledger(store)).toHaveLength(6);
      // Account type backfilled from the OFX.
      expect((await store.findAccountByKey('CHK9'))!.type).toBe('checking');
    });

    it('two legit identical same-day charges present in both OFX and CSV → exactly 2 rows, either order', async () => {
      for (const order of [
        [OFX, CSV],
        [CSV, OFX],
      ] as const) {
        const store = make();
        for (const doc of order) await imp(store, doc, doc === OFX ? 'jan.ofx' : 'jan.csv', doc === CSV ? 'CHK9' : undefined);
        const cafe = (await ledger(store)).filter((t) => t.date === '2026-01-03' && t.amountCents === -450);
        expect(cafe).toHaveLength(2);
      }
    });

    it('a third identical charge only in the CSV is kept (never lose a real txn)', async () => {
      const store = make();
      await imp(store, OFX, 'jan.ofx');
      const rows = [
        { date: '2026-01-03', cents: -450, name: 'BLUE FERN CAFE' },
        { date: '2026-01-03', cents: -450, name: 'BLUE FERN CAFE' },
        { date: '2026-01-03', cents: -450, name: 'BLUE FERN CAFE' },
      ];
      const r = await imp(store, csvDoc(rows, 0), 'cafe.csv', 'CHK9');
      expect(r).toMatchObject({ rowsNew: 1, rowsDup: 2 });
      expect(dupItems(r, 'likely-duplicate')).toHaveLength(2);
      // Same-day same-desc rows already claimed by this file are not flagged as near matches.
      expect(dupItems(r, 'possible-duplicate')).toEqual([]);
      expect((await ledger(store)).filter((t) => t.date === '2026-01-03')).toHaveLength(3);
    });

    it('reissued FITIDs across overlapping OFX exports → 0 new for the overlap + review items', async () => {
      const store = make();
      const first = ofxDoc('CHK9', '2026-01-01', '2026-01-20', WINDOW.slice(0, 5), 50000);
      await imp(store, first, 'jan-a.ofx');
      // Second export re-keys every FITID (bank migration) and adds one new txn.
      const reissued = [...WINDOW.slice(2, 6)].map((r, i) => ({ ...r, fitid: `NEW-${i}` }));
      const r = await imp(store, ofxDoc('CHK9', '2026-01-07', '2026-01-31', reissued, 48401), 'jan-b.ofx');
      expect(r).toMatchObject({ rowsNew: 1, rowsDup: 3 });
      const items = dupItems(r, 'likely-duplicate');
      expect(items).toHaveLength(3);
      for (const i of items) expect(i.reason).toMatch(/reissued FITID/);
      expect(items.map((i) => i.txn!.fitid).sort()).toEqual(['NEW-0', 'NEW-1', 'NEW-2']);
      expect(await ledger(store)).toHaveLength(6);
      // Re-importing the same reissued file is a no-op batch.
      const again = await imp(store, ofxDoc('CHK9', '2026-01-07', '2026-01-31', reissued, 48401), 'jan-b.ofx');
      expect(again.duplicateFile).toBe(true);
    });

    it('same FITID in an overlapping OFX stays a plain primary dup (no review item)', async () => {
      const store = make();
      await imp(store, ofxDoc('CHK9', '2026-01-01', '2026-01-20', WINDOW.slice(0, 5), 50000), 'a.ofx');
      const r = await imp(store, ofxDoc('CHK9', '2026-01-07', '2026-01-31', WINDOW.slice(2), 48401), 'b.ofx');
      expect(r).toMatchObject({ rowsNew: 1, rowsDup: 3 });
      expect(r.reviewItems.filter((i) => i.kind === 'likely-duplicate' || i.kind === 'possible-duplicate')).toEqual([]);
    });

    it('near match (same cents, ±2 days, different desc, other format) → inserted + possible-duplicate', async () => {
      const store = make();
      const o = await imp(store, OFX, 'jan.ofx');
      const amzn = [
        { date: '2026-01-29', cents: -1599, name: 'STREAMFLIX.COM 866-555' }, // 1 day off, desc differs
        { date: '2026-01-10', cents: -14366, name: 'GREENLEAF MKT' }, // 2 days off
        { date: '2026-01-23', cents: -145000, name: 'MAPLEWOOD RENT' }, // 3 days off → no item
      ];
      const r = await imp(store, csvDoc(amzn, 0), 'near.csv', 'CHK9');
      expect(r).toMatchObject({ rowsNew: 3, rowsDup: 0 });
      expect(dupItems(r, 'likely-duplicate')).toEqual([]);
      const near = dupItems(r, 'possible-duplicate');
      expect(near.map((i) => i.txn!.date).sort()).toEqual(['2026-01-10', '2026-01-29']);
      const txns = await ledger(store);
      expect(txns).toHaveLength(9);
      for (const i of near) {
        expect(txns.some((t) => t.id === i.txn!.id)).toBe(true); // inserted
        const matched = txns.find((t) => t.id === i.matchedTxnId)!;
        expect(matched.statementId).toBe(o.batchId);
        expect(matched.amountCents).toBe(i.txn!.amountCents);
      }
    });

    it('near match from the same format family is not flagged', async () => {
      const store = make();
      await imp(store, OFX, 'jan.ofx');
      const r = await imp(
        store,
        ofxDoc('CHK9', '2026-01-25', '2026-01-31', [{ date: '2026-01-29', cents: -1599, name: 'STREAMFLIX 2', fitid: 'Z-1' }], 0),
        'late.ofx'
      );
      expect(r.rowsNew).toBe(1);
      expect(dupItems(r, 'possible-duplicate')).toEqual([]);
    });

    it('a real fixture month re-exported as CSV adds 0 rows (chk_2026-05.ofx)', async () => {
      const store = make();
      const fx = loadFixtures();
      const pick = (n: string) => fx.find((f) => f.meta.file === n)!;
      for (const n of ['chk_2026-04.ofx', 'chk_2026-05.ofx']) {
        await importStatement(store, pick(n).parsed, pick(n).bytes, { fileName: n });
      }
      const may = pick('chk_2026-05.ofx').parsed;
      const before = (await store.listTxns((await store.findAccountByKey(may.accountId))!.id)).length;
      const doc = csvDoc(
        may.txns.map((t) => ({ date: t.date, cents: t.amountCents, name: t.payee })),
        may.closingBalance!.amountCents
      );
      const r = await imp(store, doc, 'chk_2026-05.csv', may.accountId);
      expect(r).toMatchObject({ rowsNew: 0, rowsDup: may.txns.length });
      expect(dupItems(r, 'likely-duplicate')).toHaveLength(may.txns.length);
      expect(r.status).not.toBe('unverified');
      expect((await store.listTxns(r.accountId)).length).toBe(before);
    });
  });

  describe(`identical-period re-export (review L1): ${name}`, () => {
    const one = [{ date: '2026-05-01', cents: 1234, name: 'INTEREST PAID', fitid: 'I-1' }];
    it('a single-day statement re-exported with different bytes is not chained to its twin (no false gap)', async () => {
      const store = make();
      const a = ofxDoc('SAV9', '2026-05-01', '2026-05-01', one, 101234, 'SAVINGS');
      const r1 = await imp(store, a, 'sav-a.ofx');
      expect(r1.status).toBe('unchecked');
      const r2 = await imp(store, `${a}\n`, 'sav-b.ofx');
      expect(r2.duplicateFile).toBe(false);
      expect(r2.rowsNew).toBe(0);
      expect(r2.status).not.toBe('unverified');
      expect(r2.gap?.value ?? 0).toBe(0);
      const stmts = await store.listStatements(r1.accountId);
      expect(stmts.map((s) => s.status)).not.toContain('unverified');
    });

    it('with a predecessor, both twins reconcile against the same predecessor (verified)', async () => {
      const store = make();
      const apr = ofxDoc('SAV9', '2026-04-01', '2026-04-30', [{ date: '2026-04-15', cents: 500, name: 'DEPOSIT', fitid: 'D-1' }], 100000, 'SAVINGS');
      await imp(store, apr, 'sav-apr.ofx');
      const a = ofxDoc('SAV9', '2026-05-01', '2026-05-01', one, 101234, 'SAVINGS');
      const r1 = await imp(store, a, 'sav-a.ofx');
      expect(r1.status).toBe('verified');
      const r2 = await imp(store, `${a}\n`, 'sav-b.ofx');
      expect(r2.status).toBe('verified');
      expect(r2.gap?.value).toBe(0);
      expect((await store.listStatements(r1.accountId)).map((s) => s.status)).toEqual(['unchecked', 'verified', 'verified']);
    });
  });

  describe(`multi-statement OFX import: ${name}`, () => {
    const multi = `<OFX>
<BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD
<BANKACCTFROM><ACCTID>CHK1<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20260101<DTEND>20260131
<STMTTRN><DTPOSTED>20260105<TRNAMT>-10.00<FITID>A1<NAME>ONE</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL><BALAMT>100.00<DTASOF>20260131</LEDGERBAL>
</STMTRS></STMTTRNRS>
<STMTTRNRS><STMTRS><CURDEF>USD
<BANKACCTFROM><ACCTID>SAV2<ACCTTYPE>SAVINGS</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20260102<DTEND>20260130
<STMTTRN><DTPOSTED>20260110<TRNAMT>5.00<FITID>B1<NAME>TWO</STMTTRN>
<STMTTRN><DTPOSTED>20260111<TRNAMT>6.00<FITID>B2<NAME>THREE</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL><BALAMT>900.00<DTASOF>20260130</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
<CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>USD
<CCACCTFROM><ACCTID>CC3</CCACCTFROM>
<BANKTRANLIST><DTSTART>20260101<DTEND>20260131
<STMTTRN><DTPOSTED>20260112<TRNAMT>-7.00<FITID>C1<NAME>FOUR</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL><BALAMT>-7.00<DTASOF>20260131</LEDGERBAL>
</CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1>
</OFX>`;
    const statements = (): ParsedStatement[] => {
      const res = parseStatement(multi, { fileName: 'multi.ofx' });
      if (res.kind !== 'parsed') throw new Error('not parsed');
      return res.statements;
    };

    it('imports each statement under its own account; re-import is a no-op per account (file sha256)', async () => {
      const store = make();
      const rs = await importStatements(store, statements(), multi, { fileName: 'multi.ofx' });
      expect(rs.map((r) => r.rowsNew)).toEqual([1, 2, 1]);
      expect(new Set(rs.map((r) => r.accountId)).size).toBe(3);
      const accts = await store.listAccounts();
      expect(accts.map((a) => [a.externalKey, a.type])).toEqual([
        ['CHK1', 'checking'],
        ['SAV2', 'savings'],
        ['CC3', 'credit_card'],
      ]);
      for (const r of rs) {
        const s = (await store.getStatement(r.batchId))!;
        expect(s.accountId).toBe(r.accountId);
        expect(s.fileSha256).toBe((await store.getStatement(rs[0]!.batchId))!.fileSha256);
      }
      const again = await importStatements(store, statements(), multi, { fileName: 'multi.ofx' });
      expect(again.map((r) => [r.duplicateFile, r.rowsNew, r.batchId])).toEqual(rs.map((r) => [true, 0, r.batchId]));
      // A single-statement import of one of them is also recognized per account.
      const single = await importStatement(store, statements()[1]!, multi, { fileName: 'multi.ofx' });
      expect(single.duplicateFile).toBe(true);
    });

    it('is atomic for the whole file and refuses ambiguous inputs', async () => {
      const store = make();
      const [chk, sav] = statements() as [ParsedStatement, ParsedStatement];
      await expect(
        importStatements(store, [chk, sav, { ...sav, txns: [...sav.txns] }], multi, { fileName: 'x.ofx' })
      ).rejects.toThrow(/more than one statement for account SAV2/);
      expect(await store.listAccounts()).toEqual([]);
      const acct = await store.createAccount({ externalKey: 'forced', type: null });
      await expect(
        importStatements(store, [chk, sav], multi, { fileName: 'x.ofx', accountId: acct.id })
      ).rejects.toThrow(/cannot be forced/);
      const ok = await importStatements(store, [chk], multi, { fileName: 'x.ofx', accountId: acct.id });
      expect(ok[0]!.accountId).toBe(acct.id);
    });
  });

  describe(`multiset matching, review C2 H1/M1 repros: ${name}`, () => {
    const COFFEE = { date: '2026-01-15', cents: -500, name: 'COFFEE SHOP' };
    // December predecessor so January statements reconcile (closing 10000).
    const DEC = ofxDoc('CHK9', '2025-12-01', '2025-12-31', [{ date: '2025-12-10', cents: 100, name: 'INTEREST', fitid: 'D-1' }], 10000);
    const linkedIds = async (store: LedgerStore, batchId: string) => (await store.listStatementTxns(batchId)).map((t) => t.id);
    const fitids = async (store: LedgerStore) => (await ledger(store)).map((t) => t.fitid).filter((f) => f !== null).sort();

    it('2a: superset OFX listing a new same-day identical charge before the known FITID keeps both, links each once', async () => {
      const store = make();
      await imp(store, DEC, 'dec.ofx');
      const r1 = await imp(store, ofxDoc('CHK9', '2026-01-01', '2026-01-15', [{ ...COFFEE, fitid: 'FIT-1' }], 9500), 'jan-a.ofx');
      expect(r1.status).toBe('verified');
      const r2 = await imp(
        store,
        ofxDoc('CHK9', '2026-01-01', '2026-01-31', [{ ...COFFEE, fitid: 'FIT-2' }, { ...COFFEE, fitid: 'FIT-1' }], 9000),
        'jan-b.ofx'
      );
      expect(r2).toMatchObject({ rowsNew: 1, rowsDup: 1 });
      expect(dupItems(r2, 'likely-duplicate')).toEqual([]);
      expect(await fitids(store)).toEqual(['D-1', 'FIT-1', 'FIT-2']);
      const byFitid = new Map((await ledger(store)).map((t) => [t.fitid, t.id]));
      // File order, each txn once.
      expect(await linkedIds(store, r2.batchId)).toEqual([byFitid.get('FIT-2'), byFitid.get('FIT-1')]);
      expect((await store.getStatement(r2.batchId))!.rowsLikelyDup).toBe(0);
      expect(r2.status).toBe('verified');
    });

    it('2a, three same-day identical charges: superset in reverse order adds exactly the new one', async () => {
      const store = make();
      await imp(store, ofxDoc('CHK9', '2026-01-01', '2026-01-15', [{ ...COFFEE, fitid: 'FIT-1' }, { ...COFFEE, fitid: 'FIT-2' }], 9000), 'a.ofx');
      const r = await imp(
        store,
        ofxDoc('CHK9', '2026-01-01', '2026-01-31', [{ ...COFFEE, fitid: 'FIT-3' }, { ...COFFEE, fitid: 'FIT-2' }, { ...COFFEE, fitid: 'FIT-1' }], 8500),
        'b.ofx'
      );
      expect(r).toMatchObject({ rowsNew: 1, rowsDup: 2 });
      expect(dupItems(r, 'likely-duplicate')).toEqual([]);
      expect(await fitids(store)).toEqual(['FIT-1', 'FIT-2', 'FIT-3']);
      const ids = await linkedIds(store, r.batchId);
      expect(ids).toHaveLength(3);
      expect(new Set(ids).size).toBe(3);
    });

    it('2b (exact repro): boundary-day CSV charge matching an OFX txn is skipped as likely-duplicate; zero gap is NOT verified', async () => {
      const store = make();
      await imp(store, ofxDoc('CHK9', '2026-01-01', '2026-01-15', [{ ...COFFEE, fitid: 'FIT-1' }], 9500), 'jan-a.ofx');
      const r2 = await imp(store, csvDoc([COFFEE], 9000), 'jan-b.csv', 'CHK9');
      expect(r2).toMatchObject({ rowsNew: 0, rowsDup: 1 });
      const items = dupItems(r2, 'likely-duplicate');
      expect(items).toHaveLength(1);
      expect(items[0]!.txn).toMatchObject({ date: COFFEE.date, amountCents: -500, payee: 'COFFEE SHOP' }); // restorable
      // opening 9500 (file) − 500 = 9000 only if the skipped row IS txn FIT-1, so the batch is not verified.
      expect(r2.status).toBe('unchecked');
      expect(r2.gap).toBeUndefined();
      const s = (await store.getStatement(r2.batchId))!;
      expect(s).toMatchObject({ status: 'unchecked', rowsLikelyDup: 1, gapCents: null });
      expect(s.reconcileNote).toMatch(/only if the 1 row\(s\) skipped as likely duplicates/);
      expect(r2.reviewItems.filter((i) => i.kind === 'reconcile-unchecked' && i.statementId === r2.batchId)).toHaveLength(1);
      // Recomputed on a later import (order-independent): still not verified.
      await imp(store, ofxDoc('CHK9', '2026-02-01', '2026-02-28', [], 9000), 'feb.ofx');
      expect((await store.getStatement(r2.batchId))!.status).toBe('unchecked');
    });

    it('2b with a predecessor: the missing distinct charge shows as an unverified gap of −500', async () => {
      const store = make();
      await imp(store, DEC, 'dec.ofx');
      await imp(store, ofxDoc('CHK9', '2026-01-01', '2026-01-15', [{ ...COFFEE, fitid: 'FIT-1' }], 9500), 'jan-a.ofx');
      const r2 = await imp(store, csvDoc([COFFEE], 9000), 'jan-b.csv', 'CHK9');
      expect(r2).toMatchObject({ rowsNew: 0, rowsDup: 1, status: 'unverified' });
      expect(r2.gap?.value).toBe(-500);
      expect(dupItems(r2, 'likely-duplicate')).toHaveLength(1);
    });

    it('same CSV rows re-exported (different bytes, reversed order) → 0 inserted, silent', async () => {
      const store = make();
      const rows = [
        { date: '2026-01-03', cents: -450, name: 'BLUE FERN CAFE' },
        { date: '2026-01-03', cents: -450, name: 'BLUE FERN CAFE' },
        { date: '2026-01-07', cents: 250000, name: 'ACME PAYROLL' },
      ];
      const r1 = await imp(store, csvDoc(rows, 300000), 'a.csv', 'CHK9');
      expect(r1.rowsNew).toBe(3);
      const r2 = await imp(store, csvDoc([...rows].reverse(), 300000), 'b.csv', 'CHK9');
      expect(r2).toMatchObject({ rowsNew: 0, rowsDup: 3, duplicateFile: false });
      expect(r2.reviewItems.filter((i) => i.kind === 'likely-duplicate' || i.kind === 'possible-duplicate')).toEqual([]);
      expect(await ledger(store)).toHaveLength(3);
      expect(new Set(await linkedIds(store, r2.batchId)).size).toBe(3);
    });

    it('superset CSV with one more identical charge → exactly 1 inserted, unique keys', async () => {
      const store = make();
      const cafe = { date: '2026-01-03', cents: -450, name: 'BLUE FERN CAFE' };
      await imp(store, csvDoc([cafe, cafe], 10000), 'a.csv', 'CHK9');
      const r = await imp(store, csvDoc([cafe, cafe, cafe, { date: '2026-01-04', cents: -100, name: 'GUM' }], 9450), 'b.csv', 'CHK9');
      expect(r).toMatchObject({ rowsNew: 2, rowsDup: 2 });
      expect(dupItems(r, 'likely-duplicate')).toEqual([]);
      const txns = await ledger(store);
      expect(txns.filter((t) => t.date === '2026-01-03')).toHaveLength(3);
      expect(new Set(txns.map((t) => t.dedupeKey)).size).toBe(txns.length);
      // Re-importing the smaller file afterwards adds nothing.
      expect((await imp(store, `${csvDoc([cafe, cafe], 10000)}\n`, 'a2.csv', 'CHK9')).rowsNew).toBe(0);
    });
  });
}
