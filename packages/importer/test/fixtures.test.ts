import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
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

function listStatementFiles(dir: string): string[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    return [];
  }
  return readdirSync(dir)
    .filter((name) => {
      const ext = extname(name).toLowerCase();
      return ext === '.ofx' || ext === '.qfx' || ext === '.csv';
    })
    .sort();
}

const statementFiles = listStatementFiles(fixturesDir);

describe.skipIf(statementFiles.length === 0)(
  'Shared statement fixtures (../../fixtures/statements/*)',
  () => {
    it('parses every generated OFX, QFX, and CSV fixture cleanly', () => {
      const confirmedProfiles: CsvProfile[] = [];
      let parsedDirectlyCount = 0;
      let mappedViaWizardCount = 0;
      let totalTxns = 0;

      for (const fileName of statementFiles) {
        const fullPath = join(fixturesDir, fileName);
        const bytes = readFileSync(fullPath);
        const ext = extname(fileName).toLowerCase();
        const isCsv = ext === '.csv';

        const parseOpts: {
          fileName: string;
          accountId?: string;
          profiles: CsvProfile[];
        } = {
          fileName,
          profiles: confirmedProfiles,
        };
        if (isCsv) {
          parseOpts.accountId = `csv-${fileName.split('_')[0]}`;
        }

        let res = parseStatement(bytes, parseOpts);

        if (res.kind === 'needs-mapping') {
          expect(isCsv).toBe(true);
          mappedViaWizardCount += 1;
          const newProfile = confirmProposal(res.proposal, { invert: true });
          confirmedProfiles.push(newProfile);

          res = parseStatement(bytes, {
            fileName,
            accountId: `csv-${fileName.split('_')[0]}`,
            profiles: confirmedProfiles,
          });
        } else {
          parsedDirectlyCount += 1;
        }

        expect(res.kind).toBe('parsed');
        if (res.kind !== 'parsed') continue;

        const { statement } = res;
        expect(statement.accountId.length).toBeGreaterThan(0);
        expect(statement.txns.length).toBe(statement.rowsSeen);
        totalTxns += statement.txns.length;

        for (const txn of statement.txns) {
          expect(txn.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
          expect(Number.isInteger(txn.amountCents)).toBe(true);
          expect(txn.payee.length).toBeGreaterThan(0);
        }
      }

      expect(totalTxns).toBeGreaterThan(0);
      expect(parsedDirectlyCount + mappedViaWizardCount).toBe(
        statementFiles.length
      );
    });
  }
);
