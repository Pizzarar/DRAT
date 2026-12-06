/**
 * Engine input/output types. Everything is plain JSON-serialisable data
 * (strings, integers, booleans, null, arrays, objects); no Dates, no classes.
 */
import type { IsoDate, Month } from "./calendar.js";
import type { Bps, Cents } from "./money.js";
import type { Resolved } from "./resolved.js";

/**
 * How a card computes its minimum payment from the statement balance
 * (statement balance = opening + interest + fees + charges for the cycle).
 * The result is max(floor, rule) capped at what is owed.
 */
export type MinPaymentRule =
  /** A fixed amount each month (e.g. an installment loan). */
  | { kind: "fixed"; amountCents: Cents }
  /** pct × statement balance, at least floorCents. */
  | { kind: "percent"; pctBps: Bps; floorCents: Cents }
  /** pct × statement balance + this cycle's interest + fees, at least floorCents. */
  | { kind: "percentPlusInterest"; pctBps: Bps; floorCents: Cents };

export type PromoKind = "deferred" | "zero" | "reduced";

/**
 * A promotional rate on the whole debt balance, active for months
 * startMonth..endMonth inclusive.
 * - deferred: 0% charged; shadow interest accrues at the debt's standard APR.
 *   At the end of endMonth (after payment), if the closing balance is > 0,
 *   ALL accrued shadow interest posts as back interest in that month.
 * - zero: a true 0% promo (never back interest).
 * - reduced: a true promo at `aprBps` (never back interest).
 */
export interface Promo {
  kind: PromoKind;
  startMonth: Month;
  endMonth: Month;
  /** Required for kind "reduced"; ignored otherwise. */
  aprBps?: Resolved<Bps>;
  /** Balance-transfer fee, posted once in startMonth (if inside the simulation) on that month's opening balance. */
  transferFeeBps?: Resolved<Bps>;
  /**
   * deferred only: shadow interest already accrued before the simulation's first
   * month (when startMonth < input.startMonth). Absent → treated as $0, tagged
   * `assumed` so the ask-ranking can surface it.
   */
  shadowAccruedBefore?: Resolved<Cents>;
}

export interface Debt {
  /** Stable id, used by Plan.order and in output rows. */
  id: string;
  /** Display name, used in labels ("Visa APR"). */
  name: string;
  /** Balance at the start of input.startMonth (opening balance of the first cycle). */
  balance: Resolved<Cents>;
  /** Standard APR (also the shadow rate for a deferred promo). */
  apr: Resolved<Bps>;
  minPayment: MinPaymentRule;
  promo?: Promo;
}

/** A dated charge (+) or credit (−) on a debt, other than the plan's own payment. */
export interface DatedTxn {
  /** UUIDv7; becomes a SourceRef {kind: "txn", id}. */
  id: string;
  debtId: string;
  date: IsoDate;
  amountCents: Cents;
}

export interface SimInput {
  /** First simulated cycle (calendar month). */
  startMonth: Month;
  debts: Debt[];
  /** Known dated activity. Used for average-daily-balance interest in its cycle. */
  txns?: DatedTxn[];
  /**
   * Last month for which real ledger data is expected. A cycle at or before this
   * month that has no dated txns for a debt gets its interest tagged `assumed`
   * (constant-balance assumption about the past). Cycles after it are projections:
   * a constant balance within the cycle is the projection's premise, not a guess,
   * so their interest is `derived`. Absent → every cycle is a projection.
   */
  actualsThroughMonth?: Month;
  /** Safety cap on simulated months. Default 600. */
  maxMonths?: number;
  /**
   * Simulate at least through this month, even after every debt is paid
   * (savings keep accruing). Absent → stop once debts and dated txns are done.
   */
  throughMonth?: Month;
  /** Monthly living expenses; the default emergency-fund floor is 1 × this. */
  monthlyExpenses?: Resolved<Cents>;
  /** Savings balance at the start of input.startMonth. Absent → assumed $0. */
  savingsStart?: Resolved<Cents>;
  /**
   * Flat savings rate in bps, credited monthly on the opening savings balance as
   * balance × rate ÷ 12, half-even (monthly compounding). Absent → assumed 0.
   */
  savingsApy?: Resolved<Bps>;
}

/**
 * Which open debt gets extra money first. Re-evaluated every month.
 * - avalanche: highest APR in effect this month first (a debt in a 0% /
 *   reduced / deferred promo ranks by the rate actually charged); ties →
 *   smaller balance, then id.
 * - snowball: smallest balance first; ties → higher APR in effect, then id.
 * - cashflow: lowest balance ÷ minimum payment first (frees a minimum soonest
 *   per dollar); ties → id. A $0 minimum ranks last.
 * - custom: the listed ids first, then unlisted open debts in avalanche order.
 */
export type StrategyName = "avalanche" | "snowball" | "cashflow";
export type Strategy = StrategyName | { custom: string[] };

export interface Plan {
  /** Total paid toward debts each month (minimums + extra). */
  monthlyBudget: Resolved<Cents>;
  /** Extra-payment strategy. Default: `{custom: order}` when `order` is given, else avalanche. */
  strategy?: Strategy;
  /**
   * Legacy (E3) form of `strategy: {custom: order}`. Ignored when `strategy` is set.
   * Unlisted debts follow in avalanche order.
   */
  order?: string[];
  /**
   * Emergency-fund floor: after minimums, budget goes to savings until the
   * savings balance reaches this, and only then to extra debt payments.
   * Absent → 1 × input.monthlyExpenses (source assumed), or $0 (assumed) when
   * monthlyExpenses is not given.
   */
  efFloor?: Resolved<Cents>;
}

/**
 * A debt that gets the extra payment ahead of the strategy order through
 * `untilMonth` (inclusive) while it owes anything (E4 promo-cliff guard).
 */
export interface PriorityTarget {
  debtId: string;
  untilMonth: Month;
}

export interface DebtMonth {
  debtId: string;
  openingCents: Cents;
  /** Interest charged this cycle (0 under a zero or deferred promo). */
  interest: Resolved<Cents>;
  /** Fee posted this cycle (balance-transfer fee), or null. */
  fee: Resolved<Cents> | null;
  /** Net dated txns in this cycle (+charges / −credits). */
  chargesCents: Cents;
  minPaymentCents: Cents;
  paymentCents: Cents;
  /** Deferred promo: shadow interest accrued this cycle (not charged), or null. */
  shadowInterest: Resolved<Cents> | null;
  /** Deferred promo: back interest posted at the cliff (after payment), or null. */
  backInterest: Resolved<Cents> | null;
  closingCents: Cents;
  /** Promo active this cycle, if any. */
  promo: PromoKind | null;
  /** Payment < interest charged this cycle. */
  negativeAmortization: boolean;
}

export interface MonthRow {
  month: Month;
  debts: DebtMonth[];
  budgetCents: Cents;
  minimumsCents: Cents;
  paymentsCents: Cents;
  /** Deposit toward the emergency-fund floor (after minimums, before extra to debt). */
  efDepositCents: Cents;
  /** Budget left after every debt is paid off this month (deposited to savings). */
  savingsDepositCents: Cents;
  /** Interest credited on the opening savings balance this month. */
  savingsInterestCents: Cents;
  /** Savings at the end of the month: previous + interest + EF deposit + savings deposit. */
  savingsBalanceCents: Cents;
  /** Σ minimums − budget when the budget cannot cover the minimums (minimums are paid anyway), else 0. */
  budgetShortfallCents: Cents;
}

export interface DebtTotals {
  debtId: string;
  /** Month the balance last reached 0 (and stayed there), or null if never/never needed. */
  payoffMonth: Month | null;
  interest: Resolved<Cents>;
  backInterest: Resolved<Cents>;
  fees: Resolved<Cents>;
  charges: Resolved<Cents>;
  paid: Resolved<Cents>;
  startingCents: Cents;
  endingCents: Cents;
}

export interface SimTotals {
  totalInterest: Resolved<Cents>;
  totalBackInterest: Resolved<Cents>;
  totalFees: Resolved<Cents>;
  totalCharges: Resolved<Cents>;
  totalPaid: Resolved<Cents>;
  /** Σ savingsDepositCents (leftover after all debts are paid). */
  totalSavingsDeposits: Resolved<Cents>;
  /** Σ efDepositCents. */
  totalEfDeposits: Resolved<Cents>;
  totalSavingsInterest: Resolved<Cents>;
  /** Savings start + EF deposits + savings deposits + savings interest. */
  endingSavings: Resolved<Cents>;
}

export interface SimResult {
  startMonth: Month;
  /** The strategy that ordered extra payments (plan.strategy, or the default). */
  strategy: Strategy;
  /** Priority targets that ran ahead of the strategy (promo-cliff guard), in order. */
  priority: PriorityTarget[];
  /** The emergency-fund floor used (plan.efFloor or the default). */
  efFloor: Resolved<Cents>;
  /** The savings starting balance used (input.savingsStart or assumed $0). */
  savingsStart: Resolved<Cents>;
  months: MonthRow[];
  totals: SimTotals;
  perDebt: DebtTotals[];
  /** Month every debt is paid off, or null if not within the simulated months. */
  payoffMonth: Month | null;
  /** True when the month cap was hit with a balance still owed. */
  capped: boolean;
}
