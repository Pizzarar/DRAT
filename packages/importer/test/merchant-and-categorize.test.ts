import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  categoryOf,
  confirmCategory,
  isDerived,
  normalizeMerchant,
  type CategoryOverride,
  type DefaultRule,
  type LearnedRule,
} from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const truthPath = resolve(here, '../../../fixtures/statements/truth.json');

interface TruthTxn {
  id: string;
  accountId: string;
  date: string;
  amountCents: number;
  rawPayee: string;
  memo: string;
  merchantKey: string;
  merchant: string;
  categoryId: string;
}

interface TruthFile {
  categories: string[];
  txns: TruthTxn[];
}

const truth: TruthFile = JSON.parse(
  new TextDecoder('utf-8').decode(readFileSync(truthPath)),
) as TruthFile;

const UUIDV7_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('normalizeMerchant', () => {
  it('strips processor prefixes, store numbers, city/state tails, quotes, corporate and billing suffixes', () => {
    expect(normalizeMerchant('SQ *BLUE FERN CAFE 0042 PORTLAND OR')).toEqual({
      merchantKey: 'blue fern cafe',
      merchant: 'Blue Fern Cafe',
    });
    expect(normalizeMerchant('TST* HARBOR TACO 1187')).toEqual({
      merchantKey: 'harbor taco',
      merchant: 'Harbor Taco',
    });
    expect(normalizeMerchant('PAYPAL *STREAMFLIX')).toEqual({
      merchantKey: 'streamflix',
      merchant: 'Streamflix',
    });
    expect(
      normalizeMerchant('POS DEBIT 1293 SUNDIAL PIZZA #0220 TACOMA WA'),
    ).toEqual({
      merchantKey: 'sundial pizza',
      merchant: 'Sundial Pizza',
    });
    expect(normalizeMerchant('THE "GILDED" FORK 0098 PORTLAND OR')).toEqual({
      merchantKey: 'the gilded fork',
      merchant: 'The Gilded Fork',
    });
    expect(normalizeMerchant('NORTHWIND AIR, INC 0162345678901')).toEqual({
      merchantKey: 'northwind air',
      merchant: 'Northwind Air',
    });
    expect(normalizeMerchant('BRIGHTHOME FURNITURE, SEATTLE WA')).toEqual({
      merchantKey: 'brighthome furniture',
      merchant: 'Brighthome Furniture',
    });
    expect(normalizeMerchant('EVERGREEN DENTAL GROUP')).toEqual({
      merchantKey: 'evergreen dental',
      merchant: 'Evergreen Dental',
    });
    expect(normalizeMerchant('BRIGHTGRID ELECTRIC AUTOPAY')).toEqual({
      merchantKey: 'brightgrid electric',
      merchant: 'Brightgrid Electric',
    });
    expect(normalizeMerchant('SAFEHARBOR AUTO INSURANCE ANNUAL')).toEqual({
      merchantKey: 'safeharbor auto insurance',
      merchant: 'Safeharbor Auto Insurance',
    });
    expect(normalizeMerchant('ONLINE PAYMENT, THANK YOU')).toEqual({
      merchantKey: 'online payment, thank you',
      merchant: 'Online Payment, Thank You',
    });
    expect(normalizeMerchant('COASTLINE WATER & SEWER')).toEqual({
      merchantKey: 'coastline water & sewer',
      merchant: 'Coastline Water & Sewer',
    });
    expect(normalizeMerchant('ATM FEE NON-NETWORK')).toEqual({
      merchantKey: 'atm fee non-network',
      merchant: 'Atm Fee Non-Network',
    });
  });

  it('falls back to memo when payee is blank and handles empty input safely', () => {
    expect(normalizeMerchant('   ', 'SQ *CORNER COFFEE SEATTLE WA')).toEqual({
      merchantKey: 'corner coffee',
      merchant: 'Corner Coffee',
    });
    expect(normalizeMerchant('', '')).toEqual({
      merchantKey: '',
      merchant: '',
    });
  });

  it('matches truth.json merchantKey at >= 95% exact rate', () => {
    let keyHits = 0;
    let displayHits = 0;
    const keyMisses = new Map<string, { got: string; expected: string; count: number }>();

    for (const t of truth.txns) {
      const norm = normalizeMerchant(t.rawPayee, t.memo);
      if (norm.merchantKey === t.merchantKey) {
        keyHits += 1;
      } else {
        const prev = keyMisses.get(t.rawPayee);
        if (prev) {
          prev.count += 1;
        } else {
          keyMisses.set(t.rawPayee, {
            got: norm.merchantKey,
            expected: t.merchantKey,
            count: 1,
          });
        }
      }
      if (norm.merchant === t.merchant) {
        displayHits += 1;
      }
    }

    const keyRate = keyHits / truth.txns.length;
    const displayRate = displayHits / truth.txns.length;
    console.log(
      `[merchantKey] ${keyHits}/${truth.txns.length} (${(keyRate * 100).toFixed(2)}%) exact match | [merchant] ${displayHits}/${truth.txns.length} (${(displayRate * 100).toFixed(2)}%)`,
    );
    if (keyMisses.size > 0) {
      for (const [raw, info] of keyMisses) {
        console.log(
          `  merchantKey miss (x${info.count}): raw=${JSON.stringify(raw)} got=${JSON.stringify(info.got)} expected=${JSON.stringify(info.expected)}`,
        );
      }
    }

    expect(keyRate).toBeGreaterThanOrEqual(0.95);
  });
});

describe('categoryOf & confirmCategory', () => {
  it('uses only valid category ids from truth.json vocabulary in DEFAULT_RULES', () => {
    const valid = new Set(truth.categories);
    expect(DEFAULT_RULES.length).toBeGreaterThan(0);
    for (const rule of DEFAULT_RULES) {
      expect(valid.has(rule.categoryId), `rule ${rule.id}`).toBe(true);
    }
  });

  it('categorizes truth.json txns with DEFAULT_RULES at >= 95% accuracy and prints misses', () => {
    let correct = 0;
    const misses = new Map<
      string,
      { expected: string; got: string | null; count: number }
    >();

    for (const t of truth.txns) {
      const res = categoryOf(
        { id: t.id, payee: t.rawPayee, memo: t.memo },
        { defaultRules: DEFAULT_RULES },
      );
      if (res.value === t.categoryId) {
        correct += 1;
      } else {
        const key = `${t.merchantKey} -> ${res.value ?? 'null'} (expected ${t.categoryId})`;
        const prev = misses.get(key);
        if (prev) {
          prev.count += 1;
        } else {
          misses.set(key, {
            expected: t.categoryId,
            got: res.value,
            count: 1,
          });
        }
      }
    }

    const rate = correct / truth.txns.length;
    console.log(
      `[categoryOf] ${correct}/${truth.txns.length} (${(rate * 100).toFixed(2)}%) accurate | rules=${DEFAULT_RULES.length}`,
    );
    for (const [label, info] of misses) {
      console.log(`  category miss (x${info.count}): ${label}`);
    }

    expect(rate).toBeGreaterThanOrEqual(0.95);
  });

  it('enforces precedence: user override > learned rule > default rule > null, with exact Resolved shapes', () => {
    const txn = {
      id: '01950000-0000-7000-8000-000000000001',
      payee: 'SQ *BLUE FERN CAFE 0042 PORTLAND OR',
      memo: 'Card purchase',
    };
    const customDefaults: DefaultRule[] = [
      { id: 'r-cafe', pattern: '\\bcafe\\b', categoryId: 'dining' },
    ];
    const learned: LearnedRule[] = [
      {
        id: '01950000-0000-7000-8000-000000000010',
        merchantKey: 'blue fern cafe',
        categoryId: 'entertainment',
      },
    ];
    const overrides: CategoryOverride[] = [
      {
        id: '01950000-0000-7000-8000-000000000020',
        txnId: txn.id,
        categoryId: 'groceries',
      },
    ];

    // 1. No match -> derived(null, 'no rule matched', [])
    const none = categoryOf(txn, {
      overrides: [],
      learnedRules: [],
      defaultRules: [],
    });
    expect(none).toEqual({
      value: null,
      source: 'derived',
      math: { formula: 'no rule matched', inputs: [] },
    });
    expect(isDerived(none)).toBe(true);
    expect('from' in none).toBe(false);

    // 2. Default rule -> derived(categoryId, 'rule <ruleId>: <pattern>', [], { from: [{ kind: 'txn', id }] })
    const fromDefault = categoryOf(txn, {
      overrides: [],
      learnedRules: [],
      defaultRules: customDefaults,
    });
    expect(fromDefault).toEqual({
      value: 'dining',
      source: 'derived',
      math: { formula: 'rule r-cafe: \\bcafe\\b', inputs: [] },
      from: [{ kind: 'txn', id: txn.id }],
    });

    // 3. Learned "always" rule beats default rule
    const fromLearned = categoryOf(txn, {
      overrides: [],
      learnedRules: learned,
      defaultRules: customDefaults,
    });
    expect(fromLearned).toEqual({
      value: 'entertainment',
      source: 'derived',
      math: { formula: 'always blue fern cafe', inputs: [] },
      from: [
        { kind: 'override', id: learned[0]!.id },
        { kind: 'txn', id: txn.id },
      ],
    });

    // 4. User override beats learned rule and default rule
    const fromOverride = categoryOf(txn, {
      overrides,
      learnedRules: learned,
      defaultRules: customDefaults,
    });
    expect(fromOverride).toEqual({
      value: 'groceries',
      source: 'user',
      from: [{ kind: 'override', id: overrides[0]!.id }],
    });
    expect(isDerived(fromOverride)).toBe(false);
    expect('math' in fromOverride).toBe(false);
  });

  it('confirmCategory with always:true re-categorizes other txns of the same merchant', () => {
    const forkTxns = truth.txns.filter(
      (t) => t.merchantKey === 'the gilded fork',
    );
    expect(forkTxns.length).toBeGreaterThanOrEqual(2);

    const first = {
      id: forkTxns[0]!.id,
      payee: forkTxns[0]!.rawPayee,
      memo: forkTxns[0]!.memo,
    };
    const second = {
      id: forkTxns[1]!.id,
      payee: forkTxns[1]!.rawPayee,
      memo: forkTxns[1]!.memo,
    };

    // Confirm without always: only the first txn gets overridden
    const single = confirmCategory(first, 'dining', { always: false });
    expect(single.override.id).toMatch(UUIDV7_RE);
    expect(single.override.txnId).toBe(first.id);
    expect(single.override.categoryId).toBe('dining');
    expect('learnedRule' in single).toBe(false);

    const ctxSingle = {
      overrides: [single.override],
      learnedRules: [],
      defaultRules: DEFAULT_RULES,
    };
    expect(categoryOf(first, ctxSingle).value).toBe('dining');
    expect(categoryOf(first, ctxSingle).source).toBe('user');
    expect(categoryOf(second, ctxSingle).value).toBeNull();

    // Confirm with always:true: produces both override and learnedRule, re-categorizing all other txns
    const alwaysRes = confirmCategory(first, 'dining', { always: true });
    expect(alwaysRes.override.id).toMatch(UUIDV7_RE);
    expect(alwaysRes.learnedRule).toBeDefined();
    expect(alwaysRes.learnedRule!.id).toMatch(UUIDV7_RE);
    expect(alwaysRes.learnedRule!.merchantKey).toBe('the gilded fork');
    expect(alwaysRes.learnedRule!.categoryId).toBe('dining');

    const ctxAlways = {
      overrides: [alwaysRes.override],
      learnedRules: [alwaysRes.learnedRule!],
      defaultRules: DEFAULT_RULES,
    };

    // First txn resolves via user override
    const rFirst = categoryOf(first, ctxAlways);
    expect(rFirst.value).toBe('dining');
    expect(rFirst.source).toBe('user');
    expect(rFirst.from).toEqual([
      { kind: 'override', id: alwaysRes.override.id },
    ]);

    // Every other txn for the same merchant resolves via learned "always" rule
    for (const t of forkTxns.slice(1)) {
      const rOther = categoryOf(
        { id: t.id, payee: t.rawPayee, memo: t.memo },
        ctxAlways,
      );
      expect(rOther).toEqual({
        value: 'dining',
        source: 'derived',
        math: { formula: 'always the gilded fork', inputs: [] },
        from: [
          { kind: 'override', id: alwaysRes.learnedRule!.id },
          { kind: 'txn', id: t.id },
        ],
      });
    }
  });
});
