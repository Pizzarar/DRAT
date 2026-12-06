import { describe, expect, it } from 'vitest';
import {
  BUILTIN_CSV_PROFILES,
  confirmProposal,
  ParseError,
  parseCsvRows,
  parseStatement,
  type Cadence,
  type CsvProfile,
  type RecurringSeries,
  type SeriesCharge,
  type SeriesKind,
} from '../src/index.js';

describe('CSV parser & profile mapping', () => {
  it('throws a ParseError naming the raw value and row for ambiguous or over-precise amounts', () => {
    const csv = 'Date,Description,Amount\n2026-01-05,A,-1.00\n2026-01-06,B,"1.234,56"\n';
    let err: unknown;
    try {
      parseStatement(csv, { fileName: 'x.csv', accountId: 'a' });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ParseError);
    expect((err as ParseError).raw).toBe('1.234,56');
    expect((err as ParseError).where).toBe('row 2');
    expect(() =>
      parseStatement('Date,Description,Amount\n2026-01-05,A,0.001\n', { fileName: 'x.csv' })
    ).toThrow(ParseError);
  });

  it('exposes only the two built-in profiles (no bank-specific profiles)', () => {
    expect(BUILTIN_CSV_PROFILES.map((p) => p.headerSignature)).toEqual([
      'date,desc,amount',
      'date,desc,debit,credit',
    ]);
  });

  it('parses built-in date,desc,amount with tolerant synonyms, BOM, CRLF, and quoted commas/quotes', () => {
    const csv =
      '\uFEFFPosted Date,Description,Amount\r\n' +
      '2026-01-05,"ACME, INC.",-42.50\r\n' +
      '2026-01-06,"The ""Best"" Diner\r\nDowntown",-19.99\r\n' +
      '2026-01-10,PAYROLL DIRECT DEP,1850.00\r\n';

    const bytes = new TextEncoder().encode(csv);
    const res = parseStatement(bytes, {
      fileName: 'checking_export.csv',
      accountId: 'acct-chk-1',
    });

    expect(res.kind).toBe('parsed');
    if (res.kind !== 'parsed') return;

    expect(res.statements[0]!.format).toBe('csv');
    expect(res.statements[0]!.accountId).toBe('acct-chk-1');
    expect(res.statements[0]!.periodStart).toBe('2026-01-05');
    expect(res.statements[0]!.periodEnd).toBe('2026-01-10');
    expect(res.statements[0]!.rowsSeen).toBe(3);
    expect(res.statements[0]!.txns).toEqual([
      {
        accountId: 'acct-chk-1',
        date: '2026-01-05',
        amountCents: -4250,
        payee: 'ACME, INC.',
        memo: '',
      },
      {
        accountId: 'acct-chk-1',
        date: '2026-01-06',
        amountCents: -1999,
        payee: 'The "Best" Diner\r\nDowntown',
        memo: '',
      },
      {
        accountId: 'acct-chk-1',
        date: '2026-01-10',
        amountCents: 185000,
        payee: 'PAYROLL DIRECT DEP',
        memo: '',
      },
    ]);
  });

  it('parses built-in date,desc,debit,credit (including optional Balance column and Memo synonym)', () => {
    const csv = [
      'Date,Memo,Debit,Credit,Balance',
      '2026-06-01,MAPLEWOOD RENT,1450.00,,2727.39',
      '2026-06-05,HALCYON PAYROLL,,1850.00,4577.39',
      '2026-06-06,COFFEE SHOP,4.75,0.00,4572.64',
    ].join('\n');

    const res = parseStatement(csv, {
      fileName: 'debit_credit.csv',
      accountId: 'acct-dc',
    });

    expect(res.kind).toBe('parsed');
    if (res.kind !== 'parsed') return;

    expect(res.statements[0]!.txns).toEqual([
      {
        accountId: 'acct-dc',
        date: '2026-06-01',
        amountCents: -145000,
        payee: 'MAPLEWOOD RENT',
        memo: '',
      },
      {
        accountId: 'acct-dc',
        date: '2026-06-05',
        amountCents: 185000,
        payee: 'HALCYON PAYROLL',
        memo: '',
      },
      {
        accountId: 'acct-dc',
        date: '2026-06-06',
        amountCents: -475,
        payee: 'COFFEE SHOP',
        memo: '',
      },
    ]);
    expect(res.statements[0]!.closingBalance).toEqual({
      amountCents: 457264,
      date: '2026-06-06',
    });
  });

  it('returns MappingProposal for unknown header and round-trips with confirmProposal + invert', () => {
    const unknownCardCsv = [
      'Trans Date,Post Date,Merchant Name,Charge ($),Ref',
      '11/18/2025,11/19/2025,"THREADBARE APPAREL, LLC",99.28,RD7C7B4DA',
      '11/14/2025,11/14/2025,TUNEBOX MUSIC,10.99,R49A32179',
      '11/06/2025,11/07/2025,"ONLINE PAYMENT, THANK YOU",-160.00,R65E3B6A3',
    ].join('\r\n');

    const firstTry = parseStatement(unknownCardCsv, {
      fileName: 'lumen_card.csv',
      accountId: 'card-ccb',
    });

    expect(firstTry.kind).toBe('needs-mapping');
    if (firstTry.kind !== 'needs-mapping') return;

    const { proposal } = firstTry;
    expect(proposal.headers).toEqual([
      'Trans Date',
      'Post Date',
      'Merchant Name',
      'Charge ($)',
      'Ref',
    ]);
    expect(proposal.dateFormat).toBe('MM/DD/YYYY');
    expect(proposal.columns.date).toBe(1);
    expect(proposal.columns.description).toBe(2);
    expect(proposal.columns.amount).toBe(3);
    expect(proposal.confidence.date).toBeGreaterThan(0.8);
    expect(proposal.confidence.description).toBeGreaterThan(0.8);
    expect(proposal.confidence.amount).toBeGreaterThan(0.8);
    expect(proposal.sampleRows).toHaveLength(3);
    expect(proposal.sampleRows[0]?.parsed?.date).toBe('2025-11-19');

    const profile: CsvProfile = confirmProposal(proposal, {
      name: 'Lumen Store Card CSV',
      invert: true,
    });
    expect(profile.invert).toBe(true);
    expect(profile.dateFormat).toBe('MM/DD/YYYY');

    const secondTry = parseStatement(unknownCardCsv, {
      fileName: 'lumen_card.csv',
      accountId: 'card-ccb',
      profiles: [profile],
    });

    expect(secondTry.kind).toBe('parsed');
    if (secondTry.kind !== 'parsed') return;

    expect(secondTry.statements[0]!.accountId).toBe('card-ccb');
    expect(secondTry.statements[0]!.periodStart).toBe('2025-11-07');
    expect(secondTry.statements[0]!.periodEnd).toBe('2025-11-19');
    expect(secondTry.statements[0]!.txns).toEqual([
      {
        accountId: 'card-ccb',
        date: '2025-11-19',
        amountCents: -9928,
        payee: 'THREADBARE APPAREL, LLC',
        memo: 'RD7C7B4DA',
      },
      {
        accountId: 'card-ccb',
        date: '2025-11-14',
        amountCents: -1099,
        payee: 'TUNEBOX MUSIC',
        memo: 'R49A32179',
      },
      {
        accountId: 'card-ccb',
        date: '2025-11-07',
        amountCents: 16000,
        payee: 'ONLINE PAYMENT, THANK YOU',
        memo: 'R65E3B6A3',
      },
    ]);
  });

  it('supports MM/DD/YYYY, M/D/YY, YYYY-MM-DD, and DD/MM/YYYY when specified by the profile', () => {
    const rawCsv = [
      'Statement Export v2',
      '',
      'Booked,Payee,Value',
      '03/04/2026,Tea House,-6.40',
      '25/04/2026,Bookshop,-18.00',
    ].join('\n');

    const initial = parseStatement(rawCsv, {
      fileName: 'uk_export.csv',
      accountId: 'uk-1',
    });
    expect(initial.kind).toBe('needs-mapping');
    if (initial.kind !== 'needs-mapping') return;

    expect(initial.proposal.skipRows).toBe(2);
    expect(initial.proposal.dateFormat).toBe('DD/MM/YYYY');

    const dmyProfile = confirmProposal(initial.proposal, {
      dateFormat: 'DD/MM/YYYY',
      columns: { date: 'Booked', description: 'Payee', amount: 'Value' },
    });
    const parsedDmy = parseStatement(rawCsv, {
      fileName: 'uk_export.csv',
      accountId: 'uk-1',
      profiles: [dmyProfile],
    });
    expect(parsedDmy.kind).toBe('parsed');
    if (parsedDmy.kind !== 'parsed') return;
    expect(parsedDmy.statements[0]!.txns[0]?.date).toBe('2026-04-03');
    expect(parsedDmy.statements[0]!.txns[1]?.date).toBe('2026-04-25');

    // M/D/YY test
    const shortYearCsv = [
      'TxDate,Merchant,USD',
      '1/5/26,Corner Market,-12.34',
      '12/31/25,Bakery,-4.50',
    ].join('\n');
    const shortProposal = parseStatement(shortYearCsv, {
      fileName: 'short.csv',
      accountId: 's-1',
    });
    expect(shortProposal.kind).toBe('needs-mapping');
    if (shortProposal.kind !== 'needs-mapping') return;
    expect(shortProposal.proposal.dateFormat).toBe('M/D/YY');

    const shortProfile = confirmProposal(shortProposal.proposal);
    const parsedShort = parseStatement(shortYearCsv, {
      fileName: 'short.csv',
      accountId: 's-1',
      profiles: [shortProfile],
    });
    expect(parsedShort.kind).toBe('parsed');
    if (parsedShort.kind !== 'parsed') return;
    expect(parsedShort.statements[0]!.txns.map((t) => t.date)).toEqual([
      '2026-01-05',
      '2025-12-31',
    ]);
  });

  it('handles RFC 4180 edge cases in parseCsvRows', () => {
    const rows = parseCsvRows('a,"b,c","d""e",f\r\n1,2,3,4\r\n');
    expect(rows).toEqual([
      ['a', 'b,c', 'd"e', 'f'],
      ['1', '2', '3', '4'],
    ]);
    expect(() => parseCsvRows('a,"unclosed')).toThrow(/unclosed/i);
  });

  it('re-exports the verbatim RecurringSeries contract types for @spend-insights', () => {
    const cadence: Cadence = 'biweekly';
    const kind: SeriesKind = 'subscription';
    const charge: SeriesCharge = {
      txnId: '01939b00-0000-7000-8000-000000000001',
      date: '2026-01-15',
      amountCents: -1599,
    };
    const series: RecurringSeries = {
      id: 'series-netflix',
      merchant: 'Netflix',
      merchantKey: 'netflix',
      accountId: 'cca',
      cadence,
      kind,
      categoryId: null,
      charges: [charge],
      typicalAmountCents: -1599,
      nextExpectedDate: '2026-01-29',
      confidence: 0.95,
    };
    expect(series.charges[0]?.amountCents).toBe(-1599);
  });
});
