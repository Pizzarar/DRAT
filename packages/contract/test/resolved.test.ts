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

const factRef: SourceRef = {
  kind: 'fact',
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
    expect('label' in withFrom).toBe(false);

    const positionalLabel = stated(
      125_00,
      [stmtRef],
      { lo: 120_00, hi: 130_00 },
      'balance',
    );
    expect(positionalLabel).toEqual({
      value: 125_00,
      source: 'statement',
      from: [stmtRef],
      range: { lo: 120_00, hi: 130_00 },
      label: 'balance',
    });

    const viaOptions = stated(125_00, { label: 'balance', from: [stmtRef] });
    expect(viaOptions).toEqual({
      value: 125_00,
      source: 'statement',
      label: 'balance',
      from: [stmtRef],
    });
  });

  it('constructs userSet() values cleanly (with fact/override refs and label)', () => {
    const bare = userSet(500_00);
    expect(bare).toEqual({ value: 500_00, source: 'user' });
    expect(Object.keys(bare)).toEqual(['value', 'source']);

    const full = userSet(
      500_00,
      [factRef],
      { lo: 450_00, hi: 550_00 },
      'monthly budget',
    );
    expect(full).toEqual({
      value: 500_00,
      source: 'user',
      from: [factRef],
      range: { lo: 450_00, hi: 550_00 },
      label: 'monthly budget',
    });

    const viaOptions = userSet(500_00, {
      label: 'monthly budget',
      from: [factRef],
    });
    expect(viaOptions).toEqual({
      value: 500_00,
      source: 'user',
      label: 'monthly budget',
      from: [factRef],
    });
  });

  it('constructs assumed() values with optional from, range, and label', () => {
    const bare = assumed(2400);
    expect(bare).toEqual({ value: 2400, source: 'assumed' });
    expect(Object.keys(bare)).toEqual(['value', 'source']);

    const rangeOnly = assumed(2400, { lo: 1800, hi: 2999 });
    expect(rangeOnly).toEqual({
      value: 2400,
      source: 'assumed',
      range: { lo: 1800, hi: 2999 },
    });

    const positionalRange = assumed(2400, undefined, { lo: 1800, hi: 2999 }, 'APR');
    expect(positionalRange).toEqual({
      value: 2400,
      source: 'assumed',
      range: { lo: 1800, hi: 2999 },
      label: 'APR',
    });

    const viaOptions = assumed(2400, {
      label: 'APR',
      range: { lo: 1800, hi: 2999 },
    });
    expect(viaOptions).toEqual({
      value: 2400,
      source: 'assumed',
      label: 'APR',
      range: { lo: 1800, hi: 2999 },
    });
  });

  it('constructs derived() values with required math, optional label, and recursive inputs', () => {
    const balance = stated(1000_00, { label: 'balance', from: [stmtRef] });
    const aprBps = assumed(2400, {
      label: 'APR',
      range: { lo: 1999, hi: 2999 },
    });
    const monthlyInterest = derived(
      20_00,
      'balance * (APR / 10000) / 12',
      [balance, aprBps],
      { label: 'monthly interest', range: { lo: 16_66, hi: 24_99 } },
    );

    expect(monthlyInterest).toEqual({
      value: 20_00,
      source: 'derived',
      label: 'monthly interest',
      math: {
        formula: 'balance * (APR / 10000) / 12',
        inputs: [balance, aprBps],
      },
      range: { lo: 16_66, hi: 24_99 },
    });
    expect('from' in monthlyInterest).toBe(false);

    const endingBalance = derived(
      1020_00,
      'balance + monthlyInterest',
      [balance, monthlyInterest],
      undefined,
      'ending balance',
    );
    expect(endingBalance.math.inputs).toHaveLength(2);
    expect(endingBalance.label).toBe('ending balance');
    expect('range' in endingBalance).toBe(false);
  });

  it('narrows derived values accurately via isDerived()', () => {
    const items: Resolved<number>[] = [
      stated(100, [stmtRef]),
      userSet(200, [factRef]),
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
