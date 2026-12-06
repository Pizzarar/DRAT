import { describe, expect, it } from 'vitest';
import { computeDedupeKeys, normalizeDescription, sha256Hex } from '../src/index.js';
import type { RawTxn } from '../src/index.js';

const txn = (over: Partial<RawTxn>): RawTxn => ({
  accountId: 'A',
  date: '2026-02-24',
  amountCents: -1450,
  payee: 'SQ *BLUE FERN CAFE 0042 PORTLAND OR',
  memo: '',
  ...over,
});

describe('desc_norm', () => {
  it('uppercases, strips #refs and long digit runs, collapses whitespace', () => {
    expect(normalizeDescription('pos debit 5521 Trailhead  Fuel #2210 tacoma wa')).toBe(
      'POS DEBIT TRAILHEAD FUEL TACOMA WA'
    );
    expect(normalizeDescription('SQ *BLUE FERN CAFE 0042 PORTLAND OR')).toBe('SQ *BLUE FERN CAFE PORTLAND OR');
    expect(normalizeDescription('  Greenleaf Market # 4471\tSeattle ')).toBe('GREENLEAF MARKET SEATTLE');
    expect(normalizeDescription('ACH 123456789012 PAYROLL')).toBe('ACH PAYROLL');
    expect(normalizeDescription('7-ELEVEN 711')).toBe('7-ELEVEN 711'); // short runs kept
  });
});

describe('sha256Hex (WebCrypto)', () => {
  it('matches the known SHA-256 test vector', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex(new Uint8Array([0x61, 0x62, 0x63]))).toBe(await sha256Hex('abc'));
  });
});

describe('computeDedupeKeys', () => {
  it('uses fitid: keys when FITID is present (layer b)', async () => {
    const keys = await computeDedupeKeys({ txns: [txn({ fitid: 'F1' }), txn({ fitid: ' ' })] }, 'A');
    expect(keys[0]).toEqual({
      dedupeKey: 'fitid:F1',
      rowKey: `row:${await sha256Hex('A|2026-02-24|-1450|SQ *BLUE FERN CAFE PORTLAND OR|0')}`,
      descNorm: 'SQ *BLUE FERN CAFE PORTLAND OR',
      layer: 'fitid',
    });
    expect(keys[1]!.layer).toBe('row'); // blank FITID falls through to layer c
    // n counts every row (FITID rows too): the blank-FITID twin is occurrence 1.
    expect(keys[1]!.dedupeKey).toBe(`row:${await sha256Hex('A|2026-02-24|-1450|SQ *BLUE FERN CAFE PORTLAND OR|1')}`);
    expect(keys[1]!.rowKey).toBe(keys[1]!.dedupeKey);
  });

  it('gives FITID rows the same secondary rowKey a CSV export of the same rows gets', async () => {
    const ofx = await computeDedupeKeys(
      { txns: [txn({ fitid: 'X1' }), txn({ fitid: 'X2' }), txn({ fitid: 'X3', amountCents: -99 })] },
      'A'
    );
    const csv = await computeDedupeKeys({ txns: [txn({}), txn({ amountCents: -99 }), txn({})] }, 'A');
    expect(ofx.map((k) => k.rowKey).sort()).toEqual(csv.map((k) => k.rowKey).sort());
    expect(new Set(ofx.map((k) => k.rowKey)).size).toBe(3);
  });

  it('indexes identical tuples by occurrence within the file (layer c)', async () => {
    const same = txn({});
    const keys = await computeDedupeKeys({ txns: [same, txn({ amountCents: -100 }), same] }, 'A');
    expect(keys.map((k) => k.layer)).toEqual(['row', 'row', 'row']);
    expect(keys[0]!.dedupeKey).toBe(`row:${await sha256Hex('A|2026-02-24|-1450|SQ *BLUE FERN CAFE PORTLAND OR|0')}`);
    expect(keys[2]!.dedupeKey).toBe(`row:${await sha256Hex('A|2026-02-24|-1450|SQ *BLUE FERN CAFE PORTLAND OR|1')}`);
    expect(new Set(keys.map((k) => k.dedupeKey)).size).toBe(3);

    // An overlapping export containing only one of them maps onto occurrence 0.
    const other = await computeDedupeKeys({ txns: [txn({ payee: 'sq *blue fern cafe 0042  portland or' })] }, 'A');
    expect(other[0]!.dedupeKey).toBe(keys[0]!.dedupeKey);
    // Account is part of the key.
    const otherAcct = await computeDedupeKeys({ txns: [same] }, 'B');
    expect(otherAcct[0]!.dedupeKey).not.toBe(keys[0]!.dedupeKey);
  });
});
