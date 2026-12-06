import { describe, expect, it } from 'vitest';
import {
  SOURCE_REF_KINDS,
  assumed,
  derived,
  isDerived,
  stated,
  userSet,
  type Resolved,
  type SourceRef,
} from '../src/index.js';

const stmtRef: SourceRef = {
  kind: 'statement',
  id: '01939b9a-0000-7000-8000-000000000001',
};

const overrideRef: SourceRef = {
  kind: 'override',
  id: '01939b9a-0000-7000-8000-000000000002',
};

describe('@clearpath/contract runtime helpers', () => {
  it('exports the canonical SourceRef kinds', () => {
    expect(SOURCE_REF_KINDS).toEqual([
      'statement',
      'txn',
      'balance',
      'account',
      'override',
      'fact',
    ]);
  });

  it('constructs stated() values without undefined optional keys', () => {
    const bare = stated(125_00);
    expect(bare).toEqual({ value: 125_00, source: 'statement' });
    expect(Object.keys(bare)).toEqual(['value', 'source']);

    const withFrom = stated(125_00, [stmtRef]);
    expect(withFrom).toEqual({
      value: 125_00,
      source: 'statement',
      from: [stmtRef],
    });
    expect('range' in withFrom).toBe(false);

    const withRange = stated(125_00, [stmtRef], { lo: 120_00, hi: 130_00 });
    expect(withRange).toEqual({
      value: 125_00,
      source: 'statement',
      from: [stmtRef],
      range: { lo: 120_00, hi: 130_00 },
    });
  });

  it('constructs userSet() values cleanly', () => {
    const bare = userSet(500_00);
    expect(bare).toEqual({ value: 500_00, source: 'user' });
    expect(Object.keys(bare)).toEqual(['value', 'source']);

    const full = userSet(500_00, [overrideRef], { lo: 450_00, hi: 550_00 });
    expect(full).toEqual({
      value: 500_00,
      source: 'user',
      from: [overrideRef],
      range: { lo: 450_00, hi: 550_00 },
    });
  });

  it('constructs assumed() values with optional from and range', () => {
    const bare = assumed(2400);
    expect(bare).toEqual({ value: 2400, source: 'assumed' });
    expect(Object.keys(bare)).toEqual(['value', 'source']);

    const rangeOnly = assumed(2400, { lo: 1800, hi: 2999 });
    expect(rangeOnly).toEqual({
      value: 2400,
      source: 'assumed',
      range: { lo: 1800, hi: 2999 },
    });

    const positionalRange = assumed(2400, undefined, { lo: 1800, hi: 2999 });
    expect(positionalRange).toEqual({
      value: 2400,
      source: 'assumed',
      range: { lo: 1800, hi: 2999 },
    });

    const fromAndRange = assumed(2400, [stmtRef], { lo: 1800, hi: 2999 });
    expect(fromAndRange).toEqual({
      value: 2400,
      source: 'assumed',
      from: [stmtRef],
      range: { lo: 1800, hi: 2999 },
    });
  });

  it('constructs derived() values with required math and recursive inputs', () => {
    const balance = stated(1000_00, [stmtRef]);
    const aprBps = assumed(2400, { lo: 1999, hi: 2999 });
    const monthlyInterest = derived(
      20_00,
      'balance * (aprBps / 10000) / 12',
      [balance, aprBps],
      { lo: 16_66, hi: 24_99 },
    );

    expect(monthlyInterest).toEqual({
      value: 20_00,
      source: 'derived',
      math: {
        formula: 'balance * (aprBps / 10000) / 12',
        inputs: [balance, aprBps],
      },
      range: { lo: 16_66, hi: 24_99 },
    });
    expect('from' in monthlyInterest).toBe(false);

    const endingBalance = derived(
      1020_00,
      'balance + monthlyInterest',
      [balance, monthlyInterest],
    );
    expect(endingBalance.math.inputs).toHaveLength(2);
    expect('range' in endingBalance).toBe(false);
  });

  it('narrows derived values accurately via isDerived()', () => {
    const items: Resolved<number>[] = [
      stated(100, [stmtRef]),
      userSet(200, [overrideRef]),
      assumed(300),
      derived(600, 'a + b + c', [stated(100), userSet(200), assumed(300)]),
    ];

    expect(items.map((item) => isDerived(item))).toEqual([
      false,
      false,
      false,
      true,
    ]);

    const fourth = items[3];
    expect(fourth).toBeDefined();
    if (fourth && isDerived(fourth)) {
      expect(fourth.math.formula).toBe('a + b + c');
    }
  });
});
