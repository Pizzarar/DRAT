// Local RPC types (mock workaround; UX-RPC-SWAP replaces with @core-2's contract).
// Money is always integer cents. Dates are ISO `YYYY-MM-DD` (months `YYYY-MM`).
// Spending shapes mirror @spend-insights (SI-2..SI-4) but are defined locally.

export type Source = 'statement' | 'user' | 'derived' | 'assumed';

// SourceRef/Resolved mirror @clearpath/contract; swapped in UX-RPC-SWAP.
// 'fact' = values the user types in (APR, min payment, promo end, goal target, extra payment).
// 'override' = user edits that replace a derived value (category fix, caps, "still using this card").
export type SourceKind = 'statement' | 'txn' | 'balance' | 'account' | 'override' | 'fact';

export interface SourceRef {
  kind: SourceKind;
  id: string;
}

export interface Resolved<T> {
  value: T;
  source: Source;
  /** Human name of this value (math popover: label, then described from[0], then formula). */
  label?: string;
  /** Only for uncertain values (assumed / estimated). */
  range?: { lo: T; hi: T };
  /** Where a statement/user value came from; labels come from rpc.sources.describe. */
  from?: SourceRef[];
  /** Required when source is 'derived'. */
  math?: { formula: string; inputs: Resolved<unknown>[] };
}

export type Cents = number;
export type IsoDate = string;
export type Money = Resolved<Cents>;
export type DateValue = Resolved<IsoDate>;

export interface Account {
  id: string;
  name: string;
  kind: 'checking' | 'savings';
  balance: Money;
}

export interface Card {
  id: string;
  name: string;
  balance: Money;
  /** APR in basis points (2199 = 21.99%). */
  apr: Resolved<number>;
  minPayment: Money;
  creditLimit: Money;
  promo?: { kind: 'deferred-interest'; endsOn: DateValue; deferredInterestAccrued: Money };
  /** Looks unused: Home raises a "still using this card?" queue card. */
  maybeUnused: boolean;
  /** 'unused' once the user confirms they no longer use it. */
  status: 'active' | 'unused';
  /** Present once the user answered "still using this card?" (an 'override'). */
  usage?: Resolved<'active' | 'unused'>;
  lastUsedOn: DateValue;
}

export interface Loan {
  id: string;
  name: string;
  balance: Money;
  apr: Resolved<number>;
  minPayment: Money;
  remainingMonths: Resolved<number>;
}

export interface Transaction {
  id: string;
  date: IsoDate;
  /** Signed cents; negative = outflow. */
  amountCents: Cents;
  accountId: string;
  merchant: string;
  /** null = uncategorized. 'income' marks inflows (excluded from spend). */
  categoryId: string | null;
  isTransfer: boolean;
  /** Present when the user (or a rule) changed the category (an 'override'). */
  category?: Resolved<string | null>;
}

export type Cadence = 'weekly' | 'monthly' | 'yearly';

export interface RecurringSeries {
  merchant: string;
  cadence: Cadence;
  charges: { date: IsoDate; amountCents: Cents }[];
}

export interface RecurringCharge {
  merchant: string;
  cadence: Cadence;
  latest: Money;
  nextExpectedOn: DateValue;
  annualCost: Money;
}

export interface SavingsGoal {
  id: string;
  name: string;
  target: Money;
  saved: Money;
  targetDate: DateValue;
  monthlyContribution: Money;
  /** Contribution needed per month to hit targetDate. */
  monthlyNeeded: Money;
  /** When saved reaches target at the current contribution. */
  projectedDate: DateValue;
}

// ---- Home ----
export interface PayItem {
  id: string;
  debtId: string;
  label: string;
  amount: Money;
  dueOn: DateValue;
  reason: 'minimum' | 'extra-target' | 'promo-payoff';
}
export interface QueueCard {
  id: string;
  kind: 'still-using-card' | 'promo-ending' | 'confirm-assumption' | 'import-review';
  title: string;
  body: string;
  debtId?: string;
  /** Number backing the card (shown through <Num>). */
  figure?: Money;
}
export interface HomeSummary {
  month: string;
  cashOnHand: Money;
  payHere: PayItem[];
  totalToPay: Money;
  queue: QueueCard[];
}

// ---- Spending (mirrors @spend-insights) ----
export interface CategorySpend {
  /** null = the explicit uncategorized bucket. */
  categoryId: string | null;
  label: string;
  total: Money;
}
export interface SpendByCategory {
  month: string;
  /** Categorized spend only; transfers + inflows excluded, refunds net against their category. */
  categories: CategorySpend[];
  uncategorized: CategorySpend;
  total: Money;
}
export interface MonthTotal {
  month: string;
  total: Money;
}
export interface MerchantSpend {
  merchant: string;
  total: Money;
  count: number;
}
export interface OverspendFlag {
  categoryId: string;
  label: string;
  thisMonth: Money;
  median: Money;
  /** The 3 prior full months, oldest first. */
  priorMonths: Money[];
  cap?: Money;
  /** thisMonth - median; math inputs = thisMonth, median, the 3 prior months, cap (optional). */
  overBy: Money;
}
export type SubscriptionFlag = 'price-hike' | 'missed-charge';
export interface SubscriptionReview {
  merchant: string;
  cadence: Cadence;
  flags: SubscriptionFlag[];
  latest: Money;
  previous?: Money;
  priceIncreasePct?: Resolved<number>;
  lastChargeOn: DateValue;
  /** Present when flagged missed: charge was due by this date (incl. grace). */
  overdueSince?: DateValue;
  annualCost: Money;
}
export interface SpendingSummary {
  month: string;
  spendByCategory: SpendByCategory;
  monthlySeries: MonthTotal[];
  topMerchants: MerchantSpend[];
  overspendFlags: OverspendFlag[];
  reviewSubscriptions: SubscriptionReview[];
  recurring: RecurringCharge[];
}

// ---- Debts ----
export type DebtGoal = 'least-interest' | 'free-cash-soonest';
export interface ScheduleRow {
  month: IsoDate;
  payment: Money;
  interest: Money;
  balance: Money;
}
export interface DebtSchedule {
  debtId: string;
  name: string;
  /** Payoff priority; 1 = gets the extra first. */
  order: number;
  rows: ScheduleRow[];
  totalInterest: Money;
  payoffDate: DateValue;
}
export interface PromoCliff {
  debtId: string;
  endsOn: DateValue;
  balanceAtEnd: Money;
  deferredInterest: Money;
  /** true = balance still owed after endsOn, deferred interest charged. */
  hit: boolean;
}
export interface DebtPlan {
  goal: DebtGoal;
  extraBudget: Money;
  debts: DebtSchedule[];
  totalInterest: Money;
  payoffDate: DateValue;
  promoCliff?: PromoCliff;
  /** Echo of the what-if inputs that produced this plan. */
  payFirstDebtId?: string;
}

export interface DebtPlanRequest {
  goal: DebtGoal;
  /** Extra monthly payment on top of the assumed default (what-if). */
  extraPaymentCents?: number;
  /** Override: this debt gets the extra first. */
  payFirstDebtId?: string;
}

// ---- Goals ----
export interface GoalsSummary {
  goals: SavingsGoal[];
  totalSaved: Money;
}

// ---- Mutations ----
export type QueueAction = 'still-using' | 'not-using' | 'dismiss';
export interface CategoryRule {
  merchant: string;
  categoryId: string;
}
export interface GoalPatch {
  targetCents?: Cents;
  targetDate?: IsoDate;
  monthlyCents?: Cents;
}
export interface DescribeRequest {
  refs: SourceRef[];
}
export interface ImportFileRef {
  name: string;
}
export interface ImportResult {
  files: number;
  accounts: number;
  transactions: number;
  newQueueCards: QueueCard[];
}
