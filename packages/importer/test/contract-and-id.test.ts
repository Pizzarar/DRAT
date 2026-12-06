import { describe, expect, it } from 'vitest';
import {
  SOURCE_REF_KINDS,
  assumed,
  createUuidV7Generator,
  derived,
  isDerived,
  parseStatement,
  stated,
  userSet,
  uuidv7,
  type Resolved,
  type SourceRef,
} from '../src/index.js';

describe('@clearpath/contract integration (Resolved<T> + SourceRef)', () => {
  it('enforces discriminated union at compile time (derived requires math)', () => {
    // @ts-expect-error — source:'derived' without `math` must fail to compile
    const invalidDerived: Resolved<number> = {
      value: -500,
      source: 'derived',
    };
    expect(invalidDerived.source).toBe('derived');

    const validRef: SourceRef = {
      kind: 'txn',
      id: '01939b00-0000-7000-8000-000000000001',
    };
    expect(SOURCE_REF_KINDS).toContain(validRef.kind);
  });

  it('constructs stated, userSet, assumed, and derived Resolved values via @clearpath/contract helpers', () => {
    const stmtId = uuidv7();
    const txnId = uuidv7();
    const overrideId = uuidv7();

    const s = stated(250000, {
      from: [{ kind: 'statement', id: stmtId }],
      label: 'opening',
    });
    expect(s).toEqual({
      value: 250000,
      source: 'statement',
      from: [{ kind: 'statement', id: stmtId }],
      label: 'opening',
    });
    expect(isDerived(s)).toBe(false);

    const u = userSet('groceries', {
      from: [{ kind: 'override', id: overrideId }],
      label: 'category',
    });
    expect(u).toEqual({
      value: 'groceries',
      source: 'user',
      from: [{ kind: 'override', id: overrideId }],
      label: 'category',
    });

    const a = assumed(1999, { lo: 1500, hi: 2499 }, [{ kind: 'fact', id: txnId }], 'APR bps');
    expect(a).toEqual({
      value: 1999,
      source: 'assumed',
      range: { lo: 1500, hi: 2499 },
      from: [{ kind: 'fact', id: txnId }],
      label: 'APR bps',
    });

    const d = derived(
      0,
      'opening + sum(txns) - closing',
      [s],
      { from: [{ kind: 'txn', id: txnId }], label: 'reconcileGap' }
    );
    expect(isDerived(d)).toBe(true);
    expect(d).toEqual({
      value: 0,
      source: 'derived',
      math: {
        formula: 'opening + sum(txns) - closing',
        inputs: [s],
      },
      from: [{ kind: 'txn', id: txnId }],
      label: 'reconcileGap',
    });
  });
});

describe('uuidv7 (RFC 9562)', () => {
  const UUID_V7_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it('sets RFC 9562 version=7 and variant=0b10 bits across all random byte values', () => {
    for (const fillByte of [0x00, 0x55, 0xaa, 0xff]) {
      const id = uuidv7({
        now: () => 0x018f4e7c1234,
        randomBytes: (buf) => buf.fill(fillByte),
      });
      expect(id).toMatch(UUID_V7_REGEX);
      expect(id.slice(0, 13)).toBe('018f4e7c-1234');
      expect(id[14]).toBe('7');
      expect(['8', '9', 'a', 'b']).toContain(id[19]);
    }
  });

  it('maintains strict lexicographical time ordering across timestamps and within the same millisecond', () => {
    // 1. Across distinct timestamps with injectable clock + RNG
    const timestamps = [
      1_700_000_000_000,
      1_700_000_000_001,
      1_700_000_001_000,
      1_800_000_000_000,
    ];
    const acrossTime = timestamps.map((t) =>
      uuidv7({
        now: () => t,
        randomBytes: (buf) => buf.fill(0xff),
      })
    );
    for (let i = 1; i < acrossTime.length; i++) {
      expect(acrossTime[i - 1]! < acrossTime[i]!).toBe(true);
    }

    // 2. Within the exact same millisecond using stateful generator
    let fixedClock = 1_765_000_000_000;
    const gen = createUuidV7Generator({
      now: () => fixedClock,
      randomBytes: (buf) => buf.fill(0xab),
    });
    const sameMsBatch = Array.from({ length: 100 }, () => gen());
    for (let i = 0; i < sameMsBatch.length; i++) {
      expect(sameMsBatch[i]).toMatch(UUID_V7_REGEX);
      if (i > 0) {
        expect(sameMsBatch[i - 1]! < sameMsBatch[i]!).toBe(true);
      }
    }

    // 3. Default global uuidv7() rapid loop
    const liveBatch = Array.from({ length: 50 }, () => uuidv7());
    const unique = new Set(liveBatch);
    expect(unique.size).toBe(50);
    for (let i = 0; i < liveBatch.length; i++) {
      expect(liveBatch[i]).toMatch(UUID_V7_REGEX);
      if (i > 0) {
        expect(liveBatch[i - 1]! < liveBatch[i]!).toBe(true);
      }
    }
  });

  it('keeps parser deterministic by leaving RawTxn.id undefined', () => {
    const csv = 'Date,Description,Amount\n2026-01-15,Coffee,-4.50\n';
    const res1 = parseStatement(csv, { fileName: 'a.csv', accountId: 'chk' });
    const res2 = parseStatement(csv, { fileName: 'a.csv', accountId: 'chk' });
    expect(res1).toEqual(res2);
    expect(res1.kind).toBe('parsed');
    if (res1.kind === 'parsed') {
      expect(res1.statements[0]!.txns[0]?.id).toBeUndefined();
    }
  });
});
