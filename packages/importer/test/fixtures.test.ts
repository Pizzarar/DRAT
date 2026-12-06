import { readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  confirmProposal,
  parseStatement,
  type CsvProfile,
} from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = resolve(here, '../../../fixtures/statements');

interface TruthAccount {
  id: string;
  name: string;
  type: 'checking' | 'savings' | 'credit_card';
  maskedId: string;
  bankId: string | null;
  openingCents: number;
  closingCents: number;
  creditLimitCents: number | null;
  uniqueTxnCount: number;
}

interface TruthTxn {
  id: string;
  accountId: string;
  date: string;
  amountCents: number;
  rawPayee: string;
  memo: string;
  kind: string;
  merchantKey: string;
  merchant: string;
  categoryId: string;
  fitid: string | null;
  files: string[];
  seriesId: string | null;
}

interface TruthStatement {
  file: string;
  accountId: string;
  format:
    | 'ofx-sgml'
    | 'ofx-xml'
    | 'qfx'
    | 'csv-dialect1'
    | 'csv-dialect2'
    | 'csv-dialect3';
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

interface TruthFile {
  schemaVersion: number;
  accounts: TruthAccount[];
  txns: TruthTxn[];
  statements: TruthStatement[];
}

function listStatementFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => {
      const ext = extname(name).toLowerCase();
      return ext === '.ofx' || ext === '.qfx' || ext === '.csv';
    })
    .sort();
}

function txnSortKey(t: {
  date: string;
  amountCents: number;
  payee: string;
  fitid?: string | null;
}): string {
  return `${t.date}|${t.amountCents}|${t.payee}|${t.fitid ?? ''}`;
}

const truth: TruthFile = JSON.parse(
  new TextDecoder('utf-8').decode(readFileSync(join(fixturesDir, 'truth.json')))
) as TruthFile;
const statementFiles = listStatementFiles(fixturesDir);
const accountsById = new Map(truth.accounts.map((a) => [a.id, a]));
const statementsByFile = new Map(truth.statements.map((s) => [s.file, s]));

describe('Shared statement fixtures (../../fixtures/statements/*)', () => {
  it('covers every statement file listed in truth.json', () => {
    expect(statementFiles.length).toBeGreaterThan(0);
    const truthFiles = truth.statements.map((s) => s.file).sort();
    expect(statementFiles).toEqual(truthFiles);
  });

  it('parses every OFX/QFX fixture with exact cents, dates, payees, fitids, and balances', () => {
    const ofxStatements = truth.statements.filter(
      (s) =>
        s.format === 'ofx-sgml' || s.format === 'ofx-xml' || s.format === 'qfx'
    );
    expect(ofxStatements.length).toBeGreaterThan(0);

    for (const meta of ofxStatements) {
      const bytes = readFileSync(join(fixturesDir, meta.file));
      const res = parseStatement(bytes, { fileName: meta.file });

      expect(res.kind, meta.file).toBe('parsed');
      if (res.kind !== 'parsed') continue;

      expect(res.statements).toHaveLength(1);
      const statement = res.statements[0]!;
      const acct = accountsById.get(meta.accountId)!;
      expect(statement.format, meta.file).toBe(
        meta.format === 'qfx' ? 'qfx' : 'ofx'
      );
      expect(statement.accountId, meta.file).toBe(acct.maskedId);
      expect(statement.accountType, meta.file).toBe(acct.type);
      expect(statement.periodStart, meta.file).toBe(meta.periodStart);
      expect(statement.periodEnd, meta.file).toBe(meta.periodEnd);

      expect(meta.closingInFile, meta.file).toBe(true);
      expect(statement.closingBalance?.amountCents, meta.file).toBe(
        meta.closingCents
      );

      const expectedTxns = truth.txns.filter((t) =>
        t.files.includes(meta.file)
      );
      expect(statement.txns.length, meta.file).toBe(meta.txnCount);
      expect(statement.txns.length, meta.file).toBe(expectedTxns.length);
      expect(statement.rowsSeen, meta.file).toBe(expectedTxns.length);

      const actualSorted = [...statement.txns]
        .map((t) => ({
          date: t.date,
          amountCents: t.amountCents,
          payee: t.payee,
          memo: t.memo,
          fitid: t.fitid ?? null,
        }))
        .sort((a, b) => txnSortKey(a).localeCompare(txnSortKey(b)));

      const expectedSorted = [...expectedTxns]
        .map((t) => ({
          date: t.date,
          amountCents: t.amountCents,
          payee: t.rawPayee,
          memo: t.memo,
          fitid: t.fitid,
        }))
        .sort((a, b) => txnSortKey(a).localeCompare(txnSortKey(b)));

      expect(actualSorted, meta.file).toEqual(expectedSorted);
    }
  });

  it('auto-matches the two built-in CSV dialects with exact counts, amounts, dates, payees, and balances', () => {
    const builtinCsvStatements = truth.statements.filter(
      (s) => s.format === 'csv-dialect1' || s.format === 'csv-dialect2'
    );
    expect(builtinCsvStatements.length).toBeGreaterThan(0);

    for (const meta of builtinCsvStatements) {
      const bytes = readFileSync(join(fixturesDir, meta.file));
      const res = parseStatement(bytes, {
        fileName: meta.file,
        accountId: meta.accountId,
      });

      expect(res.kind, meta.file).toBe('parsed');
      if (res.kind !== 'parsed') continue;

      expect(res.statements).toHaveLength(1);
      const statement = res.statements[0]!;
      expect(statement.format, meta.file).toBe('csv');
      expect(statement.accountId, meta.file).toBe(meta.accountId);

      if (meta.closingInFile) {
        expect(statement.closingBalance?.amountCents, meta.file).toBe(
          meta.closingCents
        );
      } else {
        expect(statement.closingBalance, meta.file).toBeUndefined();
      }

      const expectedTxns = truth.txns.filter((t) =>
        t.files.includes(meta.file)
      );
      expect(statement.txns.length, meta.file).toBe(meta.txnCount);
      expect(statement.txns.length, meta.file).toBe(expectedTxns.length);
      expect(statement.rowsSeen, meta.file).toBe(expectedTxns.length);

      const actualSorted = [...statement.txns]
        .map((t) => ({
          date: t.date,
          amountCents: t.amountCents,
          payee: t.payee,
        }))
        .sort((a, b) => txnSortKey(a).localeCompare(txnSortKey(b)));

      const expectedSorted = [...expectedTxns]
        .map((t) => ({
          date: t.date,
          amountCents: t.amountCents,
          payee: t.rawPayee,
        }))
        .sort((a, b) => txnSortKey(a).localeCompare(txnSortKey(b)));

      expect(actualSorted, meta.file).toEqual(expectedSorted);
    }
  });

  it('yields needs-mapping for the unknown-header card CSV, then parses all months after confirmProposal(+invert)', () => {
    const unknownCsvStatements = truth.statements.filter(
      (s) => s.format === 'csv-dialect3'
    );
    expect(unknownCsvStatements.length).toBeGreaterThan(0);

    const confirmedProfiles: CsvProfile[] = [];
    let mappedCount = 0;

    for (const meta of unknownCsvStatements) {
      const bytes = readFileSync(join(fixturesDir, meta.file));
      let res = parseStatement(bytes, {
        fileName: meta.file,
        accountId: meta.accountId,
        profiles: confirmedProfiles,
      });

      if (mappedCount === 0) {
        expect(res.kind, meta.file).toBe('needs-mapping');
        if (res.kind !== 'needs-mapping') continue;

        expect(res.proposal.headers).toEqual([
          'Trans Date',
          'Post Date',
          'Merchant Name',
          'Amt',
          'Ref',
        ]);
        expect(res.proposal.columns.date).toBe(1); // Post Date
        expect(res.proposal.columns.description).toBe(2); // Merchant Name
        expect(res.proposal.columns.amount).toBe(3); // Amt
        expect(res.proposal.dateFormat).toBe('MM/DD/YYYY');

        const profile = confirmProposal(res.proposal, { invert: true });
        confirmedProfiles.push(profile);
        mappedCount += 1;

        res = parseStatement(bytes, {
          fileName: meta.file,
          accountId: meta.accountId,
          profiles: confirmedProfiles,
        });
      }

      expect(res.kind, meta.file).toBe('parsed');
      if (res.kind !== 'parsed') continue;

      expect(res.statements).toHaveLength(1);
      const statement = res.statements[0]!;
      expect(statement.format, meta.file).toBe('csv');
      expect(statement.closingBalance, meta.file).toBeUndefined();

      const expectedTxns = truth.txns.filter((t) =>
        t.files.includes(meta.file)
      );
      expect(statement.txns.length, meta.file).toBe(meta.txnCount);
      expect(statement.txns.length, meta.file).toBe(expectedTxns.length);
      expect(statement.rowsSeen, meta.file).toBe(expectedTxns.length);

      const actualSorted = [...statement.txns]
        .map((t) => ({
          date: t.date,
          amountCents: t.amountCents,
          payee: t.payee,
        }))
        .sort((a, b) => txnSortKey(a).localeCompare(txnSortKey(b)));

      const expectedSorted = [...expectedTxns]
        .map((t) => ({
          date: t.date,
          amountCents: t.amountCents,
          payee: t.rawPayee,
        }))
        .sort((a, b) => txnSortKey(a).localeCompare(txnSortKey(b)));

      expect(actualSorted, meta.file).toEqual(expectedSorted);
    }

    expect(mappedCount).toBe(1);
    expect(confirmedProfiles).toHaveLength(1);
  });

  it('verifies every file in fixtures/statements/ is accounted for across all formats', () => {
    for (const file of statementFiles) {
      expect(statementsByFile.has(file), file).toBe(true);
    }
  });
});
