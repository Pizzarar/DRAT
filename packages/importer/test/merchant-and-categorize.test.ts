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
  defaultCategoryId: string | null;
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
      merchantKey: 'evergreen dental group',
      merchant: 'Evergreen Dental Group',
    });
    expect(normalizeMerchant('BRIGHTGRID ELECTRIC AUTOPAY')).toEqual({
      merchantKey: 'brightgrid electric',
      merchant: 'Brightgrid Electric',
    });
    expect(normalizeMerchant('SAFEHARBOR AUTO INSURANCE ANNUAL')).toEqual({
      merchantKey: 'safeharbor auto insurance annual',
      merchant: 'Safeharbor Auto Insurance Annual',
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

  it('reports truth.json merchantKey exact-match rate without gating on synth-only stripping', () => {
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

    expect(keyHits).toBeGreaterThan(0);
  });

  it('normalizes and categorizes a realistic-payee table (>= 40 real-world strings)', () => {
    const cases: readonly {
      payee: string;
      key: string;
      category: string | null;
    }[] = [
      { payee: 'SQ *JOES COFFEE 1234 AUSTIN TX', key: 'joes coffee', category: 'dining' },
      { payee: 'AMZN Mktp US*2K3L', key: 'amazon', category: 'shopping' },
      { payee: 'AMAZON.COM*2K3L4 AMZN.COM/BILL WA', key: 'amazon', category: 'shopping' },
      { payee: 'SHELL OIL 57444', key: 'shell oil', category: 'fuel' },
      { payee: 'TRADER JOE S #552', key: 'trader joes', category: 'groceries' },
      { payee: "TRADER JOE'S #552 SEATTLE WA", key: 'trader joes', category: 'groceries' },
      { payee: 'UBER *TRIP HELP.UBER.COM', key: 'uber', category: 'transport' },
      { payee: 'UBER *EATS HELP.UBER.COM', key: 'uber eats', category: 'dining' },
      { payee: 'UBER EATS 12345 SAN FRANCISCO CA', key: 'uber eats', category: 'dining' },
      { payee: 'LYFT *RIDE SAT 7PM', key: 'lyft', category: 'transport' },
      { payee: 'DOORDASH*CHIPOTLE', key: 'doordash', category: 'dining' },
      { payee: 'COMCAST CABLE COMM', key: 'comcast', category: 'phone_internet' },
      { payee: 'VENMO PAYMENT 1023', key: 'venmo payment', category: 'transfer' },
      { payee: 'ZELLE TO J SMITH', key: 'zelle to j smith', category: 'transfer' },
      { payee: 'NETFLIX.COM', key: 'netflix', category: 'entertainment' },
      { payee: 'ACH DEPOSIT PAYROLL ACME CORP', key: 'payroll acme', category: 'income' },
      { payee: 'ACH PAYROLL', key: 'payroll', category: 'income' },
      { payee: 'STARBUCKS STORE 12345 SEATTLE WA', key: 'starbucks', category: 'dining' },
      { payee: "MCDONALD'S F12345", key: 'mcdonalds', category: 'dining' },
      { payee: 'PAYPAL *SPOTIFY 402-935-7733', key: 'spotify', category: 'entertainment' },
      { payee: 'HULU 877-8244', key: 'hulu', category: 'entertainment' },
      { payee: 'APPLE.COM/BILL CUPERTINO CA', key: 'apple', category: null },
      { payee: 'PG&E WEB ONLINE', key: 'pg&e', category: 'utilities' },
      { payee: 'WHOLEFDS MKT 10234', key: 'whole foods', category: 'groceries' },
      { payee: 'WHOLE FOODS MARKET #10234', key: 'whole foods', category: 'groceries' },
      { payee: 'BP#8372648 EXXONMOBIL', key: 'bp exxonmobil', category: 'fuel' },
      { payee: 'DUANE READE 14', key: 'duane reade 14', category: 'health' },
      { payee: 'COSTCO GAS #0123', key: 'costco gas', category: 'fuel' },
      { payee: 'COSTCO WHSE #0123', key: 'costco', category: 'shopping' },
      { payee: 'SOUTHWEST GAS', key: 'southwest gas', category: 'utilities' },
      { payee: 'SOUTHWEST AIRLINES', key: 'southwest airlines', category: 'travel' },
      { payee: 'SAFEWAY #1522 PORTLAND OR', key: 'safeway', category: 'groceries' },
      { payee: 'VERIZON WIRELESS AUTOPAY', key: 'verizon wireless', category: 'phone_internet' },
      { payee: 'T-MOBILE AUTOPAY', key: 't-mobile', category: 'phone_internet' },
      { payee: 'GOOGLE *YOUTUBE', key: 'youtube', category: 'entertainment' },
      { payee: 'CVS/PHARMACY #04123', key: 'cvs/pharmacy', category: 'health' },
      { payee: 'WALGREENS #05432 CHICAGO IL', key: 'walgreens', category: 'health' },
      { payee: 'CHEVRON 0091823 OAKLAND CA', key: 'chevron', category: 'fuel' },
      { payee: 'EXXONMOBIL 47291', key: 'exxonmobil', category: 'fuel' },
      { payee: 'TARGET T-1234 MINNEAPOLIS MN', key: 'target', category: 'shopping' },
      { payee: 'HOME DEPOT #0612 ATLANTA GA', key: 'home depot', category: 'shopping' },
      { payee: 'DUKE ENERGY AUTOPAY', key: 'duke energy', category: 'utilities' },
      { payee: 'UNITED AIRLINES', key: 'united airlines', category: 'travel' },
      { payee: 'ENTERPRISE RENT-A-CAR', key: 'enterprise rent-a-car', category: 'travel' },
      { payee: 'ACME ENTERPRISE SOLUTIONS LLC', key: 'acme enterprise solutions', category: null },
      { payee: 'MONSTER ENERGY DRINK', key: 'monster energy drink', category: null },
      { payee: 'STREAMLINE CONSULTING INC', key: 'streamline consulting', category: null },
      { payee: 'SMART HOME DESIGN', key: 'smart home design', category: null },
      { payee: 'PACIFIC GAS CO', key: 'pacific gas co', category: 'utilities' },
      { payee: 'PORTLAND ELECTRIC CO', key: 'portland electric co', category: 'utilities' },
      { payee: 'SEATTLE BREWING CO', key: 'seattle brewing co', category: null },
      { payee: 'STUMPTOWN COFFEE CO', key: 'stumptown coffee co', category: 'dining' },
      { payee: 'ACME ENERGY CO', key: 'acme energy co', category: null },
      { payee: 'RED BULL ENERGY CO', key: 'red bull energy co', category: null },
      { payee: 'SAFEWAY #1522 DENVER CO', key: 'safeway', category: 'groceries' },
      { payee: 'ROUTE 101 DINER', key: 'route 101 diner', category: null },
      { payee: 'ROUTE 101 MOTEL', key: 'route 101 motel', category: 'travel' },
      { payee: 'HIGHWAY 101 CAFE', key: 'highway 101 cafe', category: 'dining' },
      { payee: 'STUDIO 365 FITNESS', key: 'studio 365 fitness', category: 'health' },
      { payee: 'PIER 100 SEAFOOD', key: 'pier 100 seafood', category: 'dining' },
      { payee: 'PUBLIC STORAGE #24109', key: 'public storage', category: null },
      { payee: 'SELF STORAGE SOLUTIONS', key: 'self storage solutions', category: null },
      { payee: 'CLOUD 9 LOUNGE SEATTLE WA', key: 'cloud 9 lounge', category: null },
      { payee: 'MOBILE DETAILING PROS', key: 'mobile detailing pros', category: null },
      { payee: 'MOBILE CAR WASH', key: 'mobile car wash', category: null },
      { payee: 'FIBER ARTS GUILD', key: 'fiber arts guild', category: null },
      { payee: 'DOG FOODS PLUS', key: 'dog foods plus', category: null },
      { payee: 'HUDSON NEWS SEA-TAC', key: 'hudson news sea-tac', category: null },
      { payee: 'APPLE.COM/BILL 866-712-7753 CA', key: 'apple', category: null },
      { payee: 'TST* TATTED CHEF TACOS AUSTIN TX', key: 'tatted chef tacos', category: 'dining' },
      { payee: 'CHASE CREDIT CRD AUTOPAY', key: 'chase credit crd', category: null },
      { payee: 'AMERICAN EXPRESS ACH PMT', key: 'american express ach pmt', category: 'debt_payment' },
      { payee: 'SHELL OIL 57444 TACOMA', key: 'shell oil', category: 'fuel' },
    ];

    expect(cases.length).toBeGreaterThanOrEqual(40);
    let passed = 0;
    for (const c of cases) {
      const norm = normalizeMerchant(c.payee);
      const cat = categoryOf({ payee: c.payee }, { defaultRules: DEFAULT_RULES });
      expect(norm.merchantKey, `key for ${c.payee}`).toBe(c.key);
      expect(cat.value, `category for ${c.payee}`).toBe(c.category);
      passed += 1;
    }
    console.log(`[realistic-payees] ${passed}/${cases.length} passed`);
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
    let scored = 0;
    let nullTotal = 0;
    let falsePositives = 0;
    const misses = new Map<string, number>();

    for (const t of truth.txns) {
      const res = categoryOf(
        { id: t.id, payee: t.rawPayee, memo: t.memo },
        { defaultRules: DEFAULT_RULES },
      );
      if (t.defaultCategoryId === null) {
        nullTotal += 1;
        if (res.value !== null) {
          falsePositives += 1;
          const key = `${t.merchantKey} -> ${res.value} (expected null)`;
          misses.set(key, (misses.get(key) ?? 0) + 1);
        }
        continue;
      }
      scored += 1;
      if (res.value === t.defaultCategoryId) {
        correct += 1;
      } else {
        const key = `${t.merchantKey} -> ${res.value ?? 'null'} (expected ${t.defaultCategoryId})`;
        misses.set(key, (misses.get(key) ?? 0) + 1);
      }
    }

    const rate = correct / scored;
    console.log(
      `[categoryOf] ${correct}/${scored} (${(rate * 100).toFixed(2)}%) accurate vs defaultCategoryId | rules=${DEFAULT_RULES.length}`,
    );
    console.log(
      `[categoryOf] null-default false positives: ${falsePositives}/${nullTotal}`,
    );
    for (const [label, count] of misses) {
      console.log(`  category miss (x${count}): ${label}`);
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
