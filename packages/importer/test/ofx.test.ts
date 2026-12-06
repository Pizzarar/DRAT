import { describe, expect, it } from 'vitest';
import {
  ParseError,
  parseAmountToCents,
  parseOfx,
  parseOfxDate,
  parseStatement,
} from '../src/index.js';

const SAMPLE_OFX_SGML = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1>
<SONRS>
<STATUS>
<CODE>0
<SEVERITY>INFO
</STATUS>
<DTSERVER>20260201120000[-5:EST]
<LANGUAGE>ENG
</SONRS>
</SIGNONMSGSRSV1>
<BANKMSGSRSV1>
<STMTTRNRS>
<TRNUID>1001
<STATUS>
<CODE>0
<SEVERITY>INFO
</STATUS>
<STMTRS>
<CURDEF>USD
<BANKACCTFROM>
<BANKID>111000025
<ACCTID>CHK-9001
<ACCTTYPE>CHECKING
</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>20260101
<DTEND>20260131235959[-5:EST]
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260105
<TRNAMT>-19.99
<FITID>202601050001
<NAME>BLUE FERN &amp; CO
<MEMO>POS PURCHASE #4412
</STMTTRN>
<STMTTRN>
<TRNTYPE>XFER
<DTPOSTED>20260115143022
<TRNAMT>-400.00
<FITID>202601150002
<NAME>TRANSFER TO SAVINGS
<BANKACCTTO>
<BANKID>111000025
<ACCTID>SAV-OTHER-9999
<ACCTTYPE>SAVINGS
</BANKACCTTO>
</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260120120000.000[-5:EST]<TRNAMT>1850.10<FITID>202601200003<NAME>HALCYON PAYROLL<MEMO>DIRECT DEP</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>3430.11
<DTASOF>20260131120000[-5:EST]
</LEDGERBAL>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>
`;

const SAMPLE_OFX_XML = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>
<OFX>
  <SIGNONMSGSRSV1>
    <SONRS>
      <STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>
      <DTSERVER>20260201120000.000[0:GMT]</DTSERVER>
      <LANGUAGE>ENG</LANGUAGE>
    </SONRS>
  </SIGNONMSGSRSV1>
  <BANKMSGSRSV1>
    <STMTTRNRS>
      <TRNUID>1</TRNUID>
      <STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>
      <STMTRS>
        <CURDEF>USD</CURDEF>
        <BANKACCTFROM>
          <BANKID>999000111</BANKID>
          <ACCTID>SAV-6104</ACCTID>
          <ACCTTYPE>SAVINGS</ACCTTYPE>
        </BANKACCTFROM>
        <BANKTRANLIST>
          <DTSTART>20260101000000.000[-8:PST]</DTSTART>
          <DTEND>20260131235959.999[-8:PST]</DTEND>
          <STMTTRN>
            <TRNTYPE>CREDIT</TRNTYPE>
            <DTPOSTED>20260115120000.000[-8:PST]</DTPOSTED>
            <TRNAMT>400.00</TRNAMT>
            <FITID>XML-FIT-1</FITID>
            <NAME><![CDATA[ONLINE XFER <CHK>]]></NAME>
            <MEMO/>
          </STMTTRN>
          <STMTTRN>
            <TRNTYPE>CREDIT</TRNTYPE>
            <DTPOSTED>20260131</DTPOSTED>
            <TRNAMT>4.85</TRNAMT>
            <FITID>XML-FIT-2</FITID>
            <NAME>INTEREST PAID</NAME>
            <MEMO>APY 4.10%</MEMO>
          </STMTTRN>
        </BANKTRANLIST>
        <LEDGERBAL>
          <BALAMT>2904.85</BALAMT>
          <DTASOF>20260131</DTASOF>
        </LEDGERBAL>
      </STMTRS>
    </STMTTRNRS>
  </BANKMSGSRSV1>
</OFX>`;

const SAMPLE_QFX_CC = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1>
<SONRS>
<STATUS>
<CODE>0
<SEVERITY>INFO
</STATUS>
<DTSERVER>20260201120000[-5:EST]
<LANGUAGE>ENG
<INTU.BID>10898
<INTU.USERID>clearpath_user
</SONRS>
</SIGNONMSGSRSV1>
<CREDITCARDMSGSRSV1>
<CCSTMTTRNRS>
<TRNUID>1
<STATUS>
<CODE>0
<SEVERITY>INFO
</STATUS>
<CCSTMTRS>
<CURDEF>USD
<CCACCTFROM>
<ACCTID>XXXX-XXXX-XXXX-5512
</CCACCTFROM>
<BANKTRANLIST>
<DTSTART>20260101
<DTEND>20260131
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260110[-5:EST]
<TRNAMT>-18.90
<FITID>QFX-CC-01
<NAME>NETFLIX.COM
<MEMO>RECURRING
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260125101500Z
<TRNAMT>500.00
<FITID>QFX-CC-02
<NAME>ONLINE PAYMENT THANK YOU
</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>-421.35
<DTASOF>20260131
</LEDGERBAL>
</CCSTMTRS>
</CCSTMTTRNRS>
</CREDITCARDMSGSRSV1>
</OFX>`;

describe('OFX / QFX parser', () => {
  it('parses OFX 1.x SGML with unclosed tags, inline tags, entities, and BANKACCTTO safely', () => {
    const res = parseStatement(SAMPLE_OFX_SGML, { fileName: 'checking.ofx' });
    expect(res.kind).toBe('parsed');
    if (res.kind !== 'parsed') return;

    expect(res.statements).toHaveLength(1);
      const statement = res.statements[0]!;
    expect(statement.format).toBe('ofx');
    expect(statement.accountId).toBe('CHK-9001');
    expect(statement.accountType).toBe('checking');
    expect(statement.periodStart).toBe('2026-01-01');
    expect(statement.periodEnd).toBe('2026-01-31');
    expect(statement.rowsSeen).toBe(3);
    expect(statement.closingBalance).toEqual({
      amountCents: 343011,
      date: '2026-01-31',
    });

    expect(statement.txns).toEqual([
      {
        accountId: 'CHK-9001',
        date: '2026-01-05',
        amountCents: -1999,
        payee: 'BLUE FERN & CO',
        memo: 'POS PURCHASE #4412',
        fitid: '202601050001',
      },
      {
        accountId: 'CHK-9001',
        date: '2026-01-15',
        amountCents: -40000,
        payee: 'TRANSFER TO SAVINGS',
        memo: '',
        fitid: '202601150002',
      },
      {
        accountId: 'CHK-9001',
        date: '2026-01-20',
        amountCents: 185010,
        payee: 'HALCYON PAYROLL',
        memo: 'DIRECT DEP',
        fitid: '202601200003',
      },
    ]);
  });

  it('parses OFX 2.x XML with prolog, self-closing tags, CDATA, and Uint8Array BOM input', () => {
    const encoder = new TextEncoder();
    const bodyBytes = encoder.encode(SAMPLE_OFX_XML);
    const withBom = new Uint8Array(bodyBytes.length + 3);
    withBom.set([0xef, 0xbb, 0xbf], 0);
    withBom.set(bodyBytes, 3);

    const res = parseStatement(withBom, { fileName: 'savings.OFX' });
    expect(res.kind).toBe('parsed');
    if (res.kind !== 'parsed') return;

    expect(res.statements).toHaveLength(1);
      const statement = res.statements[0]!;
    expect(statement.format).toBe('ofx');
    expect(statement.accountId).toBe('SAV-6104');
    expect(statement.accountType).toBe('savings');
    expect(statement.periodStart).toBe('2026-01-01');
    expect(statement.periodEnd).toBe('2026-01-31');
    expect(statement.closingBalance).toEqual({
      amountCents: 290485,
      date: '2026-01-31',
    });
    expect(statement.txns).toEqual([
      {
        accountId: 'SAV-6104',
        date: '2026-01-15',
        amountCents: 40000,
        payee: 'ONLINE XFER <CHK>',
        memo: '',
        fitid: 'XML-FIT-1',
      },
      {
        accountId: 'SAV-6104',
        date: '2026-01-31',
        amountCents: 485,
        payee: 'INTEREST PAID',
        memo: 'APY 4.10%',
        fitid: 'XML-FIT-2',
      },
    ]);
  });

  it('parses QFX credit card statements via the same OFX path with format="qfx"', () => {
    const res = parseStatement(SAMPLE_QFX_CC, { fileName: 'visa_jan.qfx' });
    expect(res.kind).toBe('parsed');
    if (res.kind !== 'parsed') return;

    expect(res.statements[0]!.format).toBe('qfx');
    expect(res.statements[0]!.accountId).toBe('XXXX-XXXX-XXXX-5512');
    expect(res.statements[0]!.accountType).toBe('credit_card');
    expect(res.statements[0]!.closingBalance).toEqual({
      amountCents: -42135,
      date: '2026-01-31',
    });
    expect(res.statements[0]!.txns).toEqual([
      {
        accountId: 'XXXX-XXXX-XXXX-5512',
        date: '2026-01-10',
        amountCents: -1890,
        payee: 'NETFLIX.COM',
        memo: 'RECURRING',
        fitid: 'QFX-CC-01',
      },
      {
        accountId: 'XXXX-XXXX-XXXX-5512',
        date: '2026-01-25',
        amountCents: 50000,
        payee: 'ONLINE PAYMENT THANK YOU',
        memo: '',
        fitid: 'QFX-CC-02',
      },
    ]);
  });

  it('handles all DTPOSTED variants and rejects invalid calendar dates', () => {
    expect(parseOfxDate('20260228')).toBe('2026-02-28');
    expect(parseOfxDate('20240229')).toBe('2024-02-29'); // leap year
    expect(parseOfxDate('20260704153000')).toBe('2026-07-04');
    expect(parseOfxDate('20260704153000.123')).toBe('2026-07-04');
    expect(parseOfxDate('20260704153000[-5:EST]')).toBe('2026-07-04');
    expect(parseOfxDate('20260704153000.000[+1:CET]')).toBe('2026-07-04');
    expect(parseOfxDate('20260704[-8:PST]')).toBe('2026-07-04');

    expect(() => parseOfxDate('20260229')).toThrow(); // 2026 not leap year
    expect(() => parseOfxDate('20261301')).toThrow();
    expect(() => parseOfxDate('not-a-date')).toThrow();
  });

  it('computes exact integer cents via string math without floating-point drift', () => {
    expect(parseAmountToCents('-19.99')).toBe(-1999);
    expect(parseAmountToCents('19.99')).toBe(1999);
    expect(parseAmountToCents('18.90')).toBe(1890);
    expect(parseAmountToCents('100.10')).toBe(10010);
    expect(parseAmountToCents('-50')).toBe(-5000);
    expect(parseAmountToCents('-12.5')).toBe(-1250);
    expect(parseAmountToCents('-.50')).toBe(-50);
    expect(parseAmountToCents('1,234.56')).toBe(123456);
    expect(parseAmountToCents('(12.34)')).toBe(-1234);
    expect(parseAmountToCents('+$5')).toBe(500);
    expect(Object.is(parseAmountToCents('-0.00'), 0)).toBe(true);
  });

  it('rejects ambiguous, mis-grouped, over-precise and double-signed amounts (no rounding/guessing)', () => {
    for (const bad of [
      '1.234,56',
      '1,2.50',
      '(-12.34)',
      '-(12.34)',
      '12.345',
      '0.001',
      '-42,50',
      '1,23',
      '12,34,567',
      '1234,567',
      '--5',
      '12.',
      '.',
      '',
      '1e5',
      '12 34',
    ]) {
      expect(() => parseAmountToCents(bad), bad).toThrow(ParseError);
    }
    try {
      parseAmountToCents('12.345', 'row 7');
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ParseError);
      expect((e as ParseError).raw).toBe('12.345');
      expect((e as ParseError).where).toBe('row 7');
      expect((e as Error).message).toContain('"12.345"');
      expect((e as Error).message).toContain('row 7');
    }
  });

  it('reports the line of a bad OFX TRNAMT', () => {
    const doc = `<OFX>\n<STMTRS>\n<BANKACCTFROM><ACCTID>A1</BANKACCTFROM>\n<BANKTRANLIST>\n<STMTTRN><DTPOSTED>20260101<TRNAMT>1.234,56<FITID>F</STMTTRN>\n</BANKTRANLIST></STMTRS></OFX>`;
    expect(() => parseOfx(doc)).toThrow(/"1\.234,56".*line 5/);
  });

  it('returns one statement per STMTRS/CCSTMTRS, each txn keeping its own account', () => {
    const doc = `<OFX>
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
    const stmts = parseOfx(doc);
    expect(stmts.map((s) => s.accountId)).toEqual(['CHK1', 'SAV2', 'CC3']);
    expect(stmts.map((s) => s.accountType)).toEqual(['checking', 'savings', 'credit_card']);
    expect(stmts.map((s) => s.txns.length)).toEqual([1, 2, 1]);
    expect(stmts.map((s) => s.rowsSeen)).toEqual([1, 2, 1]);
    expect(stmts[0]!.txns[0]).toMatchObject({ accountId: 'CHK1', fitid: 'A1' });
    expect(stmts[1]!.txns.map((t) => t.accountId)).toEqual(['SAV2', 'SAV2']);
    expect(stmts[2]!.txns[0]).toMatchObject({ accountId: 'CC3', amountCents: -700 });
    expect(stmts.map((s) => s.closingBalance?.amountCents)).toEqual([10000, 90000, -700]);
    expect(stmts[1]!.periodStart).toBe('2026-01-02');

    const res = parseStatement(doc, { fileName: 'multi.ofx' });
    expect(res.kind).toBe('parsed');
    if (res.kind === 'parsed') expect(res.statements).toHaveLength(3);
  });

  it('decodes legacy Windows-1252 high bytes in OFX 1.x without throwing', () => {
    // 'CAFÉ' with 0xC9 in Windows-1252
    const prefix = new TextEncoder().encode(
      'OFXHEADER:100\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><ACCTID>A1<ACCTTYPE>CHECKING</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20260101<TRNAMT>-5.25<FITID>F1<NAME>CAF'
    );
    const suffix = new TextEncoder().encode(
      '\n</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>'
    );
    const raw = new Uint8Array(prefix.length + 1 + suffix.length);
    raw.set(prefix, 0);
    raw[prefix.length] = 0xc9; // É in Windows-1252 (invalid standalone UTF-8 byte)
    raw.set(suffix, prefix.length + 1);

    const [stmt] = parseOfx(raw);
    expect(stmt!.txns[0]?.payee).toBe('CAFÉ');
    expect(stmt!.txns[0]?.amountCents).toBe(-525);
  });
});
