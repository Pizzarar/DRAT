// Synthetic, deterministic fixture data. Nothing here is real.
import type { Account, Card, Loan, SavingsGoal, Transaction } from '../rpc/types';
import type { LeafFn } from '../rpc/resolved';

export const TODAY = '2026-12-06';
/** Last full month; the Spending tab's "this month". */
export const THIS_MONTH = '2026-11';
export const MONTHS = ['2026-08', '2026-09', '2026-10', '2026-11'];

export const CATEGORY_LABELS: Record<string, string> = {
  housing: 'Housing',
  groceries: 'Groceries',
  dining: 'Dining out',
  transport: 'Transport',
  utilities: 'Utilities',
  subscriptions: 'Subscriptions',
  shopping: 'Shopping',
  health: 'Health',
  'debt-payments': 'Loan payments',
  income: 'Income',
};

export const accounts = (r: LeafFn): Account[] => [
  { id: 'chk', name: 'Everyday Checking', kind: 'checking', balance: r(412_350, 'statement', 'Checking balance', { ref: { kind: 'balance', id: 'chk' } }) },
  { id: 'sav', name: 'Rainy-Day Savings', kind: 'savings', balance: r(1_860_000, 'statement', 'Savings balance', { ref: { kind: 'balance', id: 'sav' } }) },
];

export const cards = (r: LeafFn): Card[] => [
  {
    id: 'summit',
    name: 'Summit Rewards Visa',
    balance: r(184_000, 'statement', 'Summit balance'),
    apr: r(2199, 'statement', 'Summit APR (bps)'),
    minPayment: r(4_600, 'statement', 'Summit minimum'),
    creditLimit: r(500_000, 'statement', 'Summit limit'),
    maybeUnused: false,
    status: 'active',
    lastUsedOn: r('2026-11-29', 'statement', 'Summit last used'),
  },
  {
    id: 'hearth',
    name: 'Hearth Store Card',
    balance: r(96_000, 'statement', 'Hearth balance'),
    apr: r(2999, 'statement', 'Hearth APR after promo (bps)'),
    minPayment: r(2_500, 'statement', 'Hearth minimum'),
    creditLimit: r(150_000, 'statement', 'Hearth limit'),
    promo: {
      kind: 'deferred-interest',
      endsOn: r('2027-03-06', 'statement', 'Hearth promo ends'),
      deferredInterestAccrued: r(18_400, 'statement', 'Hearth deferred interest accrued'),
    },
    maybeUnused: false,
    status: 'active',
    lastUsedOn: r('2026-06-14', 'statement', 'Hearth last used'),
  },
  {
    id: 'ridge',
    name: 'Ridge Cash Card',
    balance: r(62_000, 'statement', 'Ridge balance'),
    apr: r(1899, 'statement', 'Ridge APR (bps)'),
    minPayment: r(2_500, 'statement', 'Ridge minimum'),
    creditLimit: r(300_000, 'statement', 'Ridge limit'),
    maybeUnused: false,
    status: 'active',
    lastUsedOn: r('2026-11-20', 'statement', 'Ridge last used'),
  },
  {
    id: 'atlas',
    name: 'Old Atlas Card',
    balance: r(0, 'statement', 'Atlas balance'),
    apr: r(2499, 'statement', 'Atlas APR (bps)'),
    minPayment: r(0, 'statement', 'Atlas minimum'),
    creditLimit: r(200_000, 'statement', 'Atlas limit'),
    maybeUnused: true,
    status: 'active',
    lastUsedOn: r('2026-04-02', 'statement', 'Atlas last used'),
  },
];

export const loan = (r: LeafFn): Loan => ({
  id: 'car',
  name: 'Harbor Auto Loan',
  balance: r(1_450_000, 'statement', 'Car loan balance'),
  apr: r(649, 'statement', 'Car loan APR (bps)'),
  minPayment: r(42_500, 'statement', 'Car loan payment'),
  remainingMonths: r(38, 'statement', 'Car loan months left'),
});

export const goals = (r: LeafFn): GoalSeed[] => [
  goalSeed(r, 'emergency', 'Emergency fund (3 months)', 1_200_000, 840_000, '2027-09-01', 60_000),
  goalSeed(r, 'trip', 'Coastline trip', 250_000, 95_000, '2027-06-01', 20_000),
];

type GoalSeed = Omit<SavingsGoal, 'monthlyNeeded' | 'projectedDate'>;

function goalSeed(r: LeafFn, id: string, name: string, target: number, saved: number, date: string, monthly: number): GoalSeed {
  // Computed fields are filled in by the mock (see mock.ts).
  return {
    id,
    name,
    target: r(target, 'user', `${name} target`),
    saved: r(saved, 'statement', `${name} saved`),
    targetDate: r(date, 'user', `${name} target date`),
    monthlyContribution: r(monthly, 'assumed', `${name} monthly contribution`, { range: { lo: Math.round(monthly * 0.8), hi: Math.round(monthly * 1.2) } }),
  };
}

// ---- Transactions ----
interface Line {
  merchant: string;
  cat: string | null;
  acct: string;
  days: number[];
  /** Per-month base cents (Aug..Nov); 0 = skip that month. */
  base: number[];
  jitter?: boolean;
}

const LINES: Line[] = [
  { merchant: 'Maple Court Rentals', cat: 'housing', acct: 'chk', days: [1], base: [135000, 135000, 135000, 135000] },
  { merchant: 'Harbor Auto Finance', cat: 'debt-payments', acct: 'chk', days: [1], base: [42500, 42500, 42500, 42500] },
  { merchant: 'Greenfield Market', cat: 'groceries', acct: 'chk', days: [3, 10, 17, 24], base: [9500, 9300, 9800, 9600], jitter: true },
  { merchant: 'Lantern Noodle Bar', cat: 'dining', acct: 'ridge', days: [6, 13, 20, 27], base: [4200, 4000, 4500, 9500], jitter: true },
  { merchant: 'Corner Bakehouse', cat: 'dining', acct: 'ridge', days: [8, 22], base: [1500, 1500, 1500, 1500] },
  { merchant: 'Metro Transit', cat: 'transport', acct: 'chk', days: [2], base: [6500, 6500, 6500, 6500] },
  { merchant: 'Fuelstop', cat: 'transport', acct: 'summit', days: [9, 23], base: [4800, 4700, 4900, 4800], jitter: true },
  { merchant: 'Riverside Power', cat: 'utilities', acct: 'chk', days: [15], base: [8200, 7600, 6900, 7400] },
  { merchant: 'PhoneCo Wireless', cat: 'utilities', acct: 'chk', days: [11], base: [4500, 4500, 4500, 4500] },
  { merchant: 'Threadline Apparel', cat: 'shopping', acct: 'summit', days: [14], base: [0, 5400, 0, 8999] },
  { merchant: 'Homeware Hub', cat: 'shopping', acct: 'summit', days: [20], base: [2900, 0, 3500, 0] },
  { merchant: 'Elm Street Pharmacy', cat: 'health', acct: 'chk', days: [18], base: [1800, 2400, 1500, 2100] },
  { merchant: 'ACME*4471 MISC', cat: null, acct: 'summit', days: [21], base: [1250, 0, 2200, 1675] },
  // Subscriptions
  { merchant: 'StreamFlix', cat: 'subscriptions', acct: 'chk', days: [4], base: [1549, 1549, 1549, 1799] },
  { merchant: 'CloudNotes', cat: 'subscriptions', acct: 'chk', days: [7], base: [299, 299, 299, 299] },
  { merchant: 'MusicBox', cat: 'subscriptions', acct: 'chk', days: [9], base: [1099, 1099, 1099, 1099] },
  { merchant: 'FitHub Gym', cat: 'subscriptions', acct: 'chk', days: [12], base: [2999, 2999, 0, 0] }, // missed charge
  { merchant: 'Pagewise Magazine', cat: 'subscriptions', acct: 'chk', days: [16], base: [899, 899, 899, 899] },
  { merchant: 'ShieldVPN', cat: 'subscriptions', acct: 'chk', days: [20], base: [0, 5999, 0, 0] }, // yearly
  // Excluded kinds
  { merchant: 'Brightside Payroll', cat: 'income', acct: 'chk', days: [5, 19], base: [-240000, -240000, -240000, -240000] },
];

const pad = (n: number) => String(n).padStart(2, '0');

export const transactions = (): Transaction[] => {
  const out: Transaction[] = [];
  let n = 0;
  const push = (date: string, amountCents: number, accountId: string, merchant: string, categoryId: string | null, isTransfer = false) =>
    out.push({ id: `t${String(++n).padStart(4, '0')}`, date, amountCents, accountId, merchant, categoryId, isTransfer });
  MONTHS.forEach((m, mi) => {
    for (const l of LINES) {
      const base = l.base[mi];
      if (base === 0) continue;
      l.days.forEach((d, i) => {
        const j = l.jitter ? ((i * 37 + mi * 53) % 40) * 10 : 0;
        // Negative base = inflow.
        const amt = base < 0 ? -base : -(base + j);
        push(`${m}-${pad(d)}`, amt, l.acct, l.merchant, l.cat);
      });
    }
    // Transfers (excluded from spend): to savings, and card payment.
    push(`${m}-06`, -30000, 'chk', 'Transfer to Savings', null, true);
    push(`${m}-06`, 30000, 'sav', 'Transfer from Checking', null, true);
    push(`${m}-25`, -15000, 'chk', 'Payment to Summit Card', null, true);
  });
  // Refund that nets against shopping in Nov.
  push('2026-11-28', 3499, 'summit', 'Threadline Apparel', 'shopping');
  out.sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? -1 : 1));
  return out;
};

/** Earlier yearly history not present in the ledger window. */
export const EXTRA_HISTORY: Record<string, { date: string; amountCents: number }[]> = {
  ShieldVPN: [{ date: '2025-09-20', amountCents: 5499 }],
};
