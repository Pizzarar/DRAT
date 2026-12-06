/**
 * Monthly simulator.
 *
 * Cycles are calendar months starting at input.startMonth. Per debt, per month:
 *
 *   opening → + interest (+ fee) (+ dated charges/credits) → − payment
 *           → (+ back interest at a deferred-promo cliff) → closing
 *
 * Budget allocation each month is the waterfall (waterfall.ts):
 *   1. every open debt gets its minimum payment (paid even if the budget is short;
 *      the gap is reported as budgetShortfallCents);
 *   2. emergency-fund floor: deposit to savings until savings ≥ the floor;
 *   3. extra goes to debts in `orderFor()` order (promo-guard targets, then the
 *      strategy), spilling to the next debt once one is paid off (freed minimums
 *      roll over because the budget is fixed);
 *   4. anything left once every debt is at 0 → savingsDepositCents.
 * Savings earn input.savingsApy ÷ 12 on the opening balance each month.
 *
 * Interest source rule (keeps projections from spamming "assumed"): a cycle at or
 * before input.actualsThroughMonth is "observed" — without dated txns its interest
 * is `derived` with an `assumed` balance-basis input (constant-balance guess about
 * the past, range bounded by that cycle's payment). Later cycles are projections,
 * whose constant in-cycle balance is the model itself → plain `derived`.
 *
 * Provenance shape: ledger numbers are plain cents; Resolved values (interest,
 * fee, shadow interest, back interest, totals) carry shallow math. A later
 * month's opening balance is a derived leaf ("closing balance of <prev month>",
 * input = the starting balance) rather than a nested chain, so the result stays
 * linear in size when serialised to JSON.
 *
 * Pure and deterministic: no Date.now, no randomness, stable iteration order.
 */
import { addMonths, compareMonths, isValidMonth, monthIndex, parseDate, type Month } from "./calendar.js";
import { cycleInterest, sortTxns, withPlannedPayment } from "./interest.js";
import { addCents, applyBps, assertCents, assertNonNegativeBps, assertNonNegativeCents, sumCents, type Cents } from "./money.js";
import { backInterestAtCliff, chargedApr, priorShadow, transferFee, validatePromo } from "./promo.js";
import { derived, stated, type Resolved } from "./resolved.js";
import { effectiveStrategy, strategyOrder, type OrderContext } from "./strategies/order.js";
import {
  allocateMonth,
  closeSavings,
  resolveEfFloor,
  resolveSavingsApy,
  resolveSavingsStart,
  savingsInterest,
} from "./waterfall.js";
import type {
  DatedTxn,
  Debt,
  DebtMonth,
  DebtTotals,
  MinPaymentRule,
  MonthRow,
  Plan,
  PriorityTarget,
  SimInput,
  SimResult,
} from "./types.js";

export const DEFAULT_MAX_MONTHS = 600;

export type { OrderContext } from "./strategies/order.js";

export interface SimOptions {
  /**
   * Debts paid ahead of the strategy order until their `untilMonth` (the
   * promo-cliff guard's override). Applied in list order. Default none.
   */
  priority?: readonly PriorityTarget[];
}

/**
 * The single seam for "which debt gets extra money first" this month: active
 * priority targets (month ≤ untilMonth, debt open) in list order, then the
 * plan's strategy order. Returns every open debt id exactly once.
 */
export function orderFor(ctx: OrderContext, plan: Plan, priority: readonly PriorityTarget[] = []): string[] {
  const openIds = new Set(ctx.open.map((o) => o.debt.id));
  const out: string[] = [];
  for (const t of priority) {
    if (openIds.has(t.debtId) && compareMonths(ctx.month, t.untilMonth) <= 0 && !out.includes(t.debtId)) out.push(t.debtId);
  }
  for (const id of strategyOrder(ctx, effectiveStrategy(plan))) if (!out.includes(id)) out.push(id);
  return out;
}

/** Minimum payment from the statement balance (opening + interest + fees + charges). */
export function minimumPayment(rule: MinPaymentRule, statementCents: Cents, interestAndFeesCents: Cents): Cents {
  if (statementCents <= 0) return 0;
  let m: Cents;
  switch (rule.kind) {
    case "fixed":
      m = rule.amountCents;
      break;
    case "percent":
      m = Math.max(rule.floorCents, applyBps(statementCents, rule.pctBps));
      break;
    case "percentPlusInterest":
      m = Math.max(rule.floorCents, applyBps(statementCents, rule.pctBps) + interestAndFeesCents);
      break;
  }
  return Math.min(m, statementCents);
}

interface DebtState {
  debt: Debt;
  balance: Cents;
  txnsByMonth: Map<Month, DatedTxn[]>;
  interests: Resolved<Cents>[];
  fees: Resolved<Cents>[];
  backs: Resolved<Cents>[];
  charges: Resolved<Cents>[];
  accruals: Resolved<Cents>[];
  chargesCents: Cents;
  paidCents: Cents;
  payoffMonth: Month | null;
  hadRow: boolean;
}

interface SavingsState {
  floor: Resolved<Cents>;
  start: Resolved<Cents>;
  apy: Resolved<number>;
  balance: Cents;
}

interface Pending {
  st: DebtState;
  row: Omit<DebtMonth, "paymentCents" | "closingCents" | "backInterest" | "negativeAmortization">;
  statementCents: Cents;
  aprBps: number;
}

export function simulate(input: SimInput, plan: Plan, opts: SimOptions = {}): SimResult {
  validate(input, plan, opts);
  const priority = (opts.priority ?? []).map((t) => ({ debtId: t.debtId, untilMonth: t.untilMonth }));
  const maxMonths = input.maxMonths ?? DEFAULT_MAX_MONTHS;
  const budget = plan.monthlyBudget.value;
  const start = resolveSavingsStart(input);
  const sav: SavingsState = {
    floor: resolveEfFloor(input, plan),
    start,
    apy: resolveSavingsApy(input),
    balance: start.value,
  };
  const throughIdx = input.throughMonth === undefined ? -Infinity : monthIndex(input.throughMonth);

  const states: DebtState[] = input.debts.map((debt) => {
    const prior = priorShadow(debt, input.startMonth);
    return {
      debt,
      balance: debt.balance.value,
      txnsByMonth: new Map(),
      interests: [],
      fees: [],
      backs: [],
      charges: [],
      accruals: prior ? [prior] : [],
      chargesCents: 0,
      paidCents: 0,
      payoffMonth: null,
      hadRow: false,
    };
  });
  const byId = new Map(states.map((s) => [s.debt.id, s]));
  let lastTxnIdx = -Infinity;
  for (const t of sortTxns(input.txns ?? [])) {
    const m = parseDate(t.date).month;
    if (compareMonths(m, input.startMonth) < 0) continue; // before the simulation: already in the balance
    const map = byId.get(t.debtId)!.txnsByMonth;
    const list = map.get(m) ?? [];
    list.push(t);
    map.set(m, list);
    lastTxnIdx = Math.max(lastTxnIdx, monthIndex(m));
  }

  const months: MonthRow[] = [];
  let capped = false;
  for (let i = 0; ; i++) {
    const month = addMonths(input.startMonth, i);
    const idx = monthIndex(month);
    const pendingWork = states.some((s) => s.balance > 0) || idx <= lastTxnIdx || idx <= throughIdx;
    if (!pendingWork) break;
    if (i >= maxMonths) {
      capped = true;
      break;
    }
    months.push(simulateMonth(input, plan, priority, budget, states, sav, month, i));
  }

  return buildResult(input, plan, priority, states, sav, months, capped);
}

function simulateMonth(
  input: SimInput,
  plan: Plan,
  priority: readonly PriorityTarget[],
  budget: Cents,
  states: DebtState[],
  sav: SavingsState,
  month: Month,
  i: number,
): MonthRow {
  const basis =
    input.actualsThroughMonth !== undefined && compareMonths(month, input.actualsThroughMonth) <= 0
      ? "observed"
      : "projected";
  const prev = addMonths(month, -1);

  // 1. Post interest, fees and charges; compute minimums.
  const pending: Pending[] = [];
  for (const st of states) {
    const { debt } = st;
    const txns = st.txnsByMonth.get(month) ?? [];
    if (st.balance <= 0 && txns.length === 0) continue;
    const opening = st.balance;
    const openingR: Resolved<Cents> =
      i === 0
        ? debt.balance
        : derived(opening, `closing balance of ${prev} (ledger row)`, [debt.balance], {
            label: `${debt.name} opening balance ${month}`,
          });
    const rate = chargedApr(debt, month);
    const interest = cycleInterest({
      opening: openingR,
      apr: rate.apr,
      month,
      txns,
      basis,
      label: `${debt.name} interest ${month}`,
    });
    let shadow: Resolved<Cents> | null = null;
    if (rate.promo === "deferred") {
      shadow = cycleInterest({
        opening: openingR,
        apr: debt.apr,
        month,
        txns,
        basis,
        label: `${debt.name} deferred (shadow) interest ${month}`,
      });
    }
    const fee = transferFee(debt, openingR, month);
    let chargesCents = 0;
    for (const t of txns) {
      chargesCents = addCents(chargesCents, t.amountCents, `${debt.id} charges`);
      st.charges.push(stated(t.amountCents, [{ kind: "txn", id: t.id }], { label: `${debt.name} transaction ${t.date}` }));
    }
    const feeCents = fee?.value ?? 0;
    const statementCents = assertCents(sumCents([opening, interest.value, feeCents, chargesCents]), `${debt.id} balance`);
    const minPaymentCents = minimumPayment(debt.minPayment, statementCents, interest.value + feeCents);

    if (fee) st.fees.push(fee);
    st.chargesCents = addCents(st.chargesCents, chargesCents, `${debt.id} charges`);
    pending.push({
      st,
      statementCents,
      aprBps: rate.apr.value,
      row: {
        debtId: debt.id,
        openingCents: opening,
        interest,
        fee,
        chargesCents,
        minPaymentCents,
        shadowInterest: shadow,
        promo: rate.promo,
      },
    });
  }

  // 2. Savings interest, then the waterfall: minimums → EF floor → extra in order → savings.
  const savingsInterestCents = savingsInterest(sav.balance, sav.apy.value);
  const afterInterest = addCents(sav.balance, savingsInterestCents, "savings");
  const ctx: OrderContext = {
    month,
    open: pending.map((p) => ({
      debt: p.st.debt,
      owedCents: p.statementCents,
      minPaymentCents: p.row.minPaymentCents,
      aprBps: p.aprBps,
    })),
  };
  const w = allocateMonth({
    budgetCents: budget,
    debts: pending.map((p) => ({ id: p.st.debt.id, owedCents: p.statementCents, minPaymentCents: p.row.minPaymentCents })),
    order: orderFor(ctx, plan, priority),
    efNeedCents: Math.max(0, sav.floor.value - afterInterest),
  });
  const pay = w.pay;
  sav.balance = closeSavings(sav.balance, savingsInterestCents, w.efDepositCents, w.savingsDepositCents);

  // 3. Apply payments, post back interest at a deferred cliff, close the month.
  const debts: DebtMonth[] = [];
  for (const p of pending) {
    const { st } = p;
    const paymentCents = pay.get(st.debt.id)!;
    // Observed constant-balance cycles: bound the assumed balance basis by this payment.
    const interest = withPlannedPayment(p.row.interest, paymentCents);
    const shadow = p.row.shadowInterest === null ? null : withPlannedPayment(p.row.shadowInterest, paymentCents);
    st.interests.push(interest);
    if (shadow) st.accruals.push(shadow);
    let closingCents = p.statementCents - paymentCents;
    const back = backInterestAtCliff(st.debt, month, closingCents, st.accruals);
    if (back) {
      st.backs.push(back);
      closingCents = assertCents(closingCents + back.value, `${st.debt.id} balance`);
    }
    st.balance = closingCents;
    st.paidCents = addCents(st.paidCents, paymentCents, `${st.debt.id} total paid`);
    st.hadRow = true;
    // A new payoff month when this cycle owed something (a re-charged debt paid off
    // again moves it forward); a credit-only cycle keeps the earlier one.
    if (closingCents > 0) st.payoffMonth = null;
    else if (p.statementCents > 0 || st.payoffMonth === null) st.payoffMonth = month;
    debts.push({
      ...p.row,
      interest,
      shadowInterest: shadow,
      paymentCents,
      backInterest: back,
      closingCents,
      negativeAmortization: paymentCents < p.row.interest.value,
    });
  }

  return {
    month,
    debts,
    budgetCents: budget,
    minimumsCents: w.minimumsCents,
    paymentsCents: w.paymentsCents,
    efDepositCents: w.efDepositCents,
    savingsDepositCents: w.savingsDepositCents,
    savingsInterestCents,
    savingsBalanceCents: sav.balance,
    budgetShortfallCents: w.budgetShortfallCents,
  };
}

function buildResult(
  input: SimInput,
  plan: Plan,
  priority: PriorityTarget[],
  states: DebtState[],
  sav: SavingsState,
  months: MonthRow[],
  capped: boolean,
): SimResult {
  const n = months.length;
  const lastMonth = n > 0 ? months[n - 1]!.month : null;
  const sum = (rs: readonly Resolved<Cents>[]) => sumCents(rs.map((r) => r.value));

  const perDebt: DebtTotals[] = states.map((st) => {
    const { debt } = st;
    const name = debt.name;
    const interest = derived(sum(st.interests), `Σ monthly interest over ${st.interests.length} months`, st.interests, {
      label: `${name} total interest`,
    });
    const backInterest = derived(
      sum(st.backs),
      st.backs.length > 0 ? "Σ deferred interest posted at promo end" : "no deferred interest posted",
      st.backs,
      { label: `${name} total deferred (back) interest` },
    );
    const fees = derived(sum(st.fees), st.fees.length > 0 ? "Σ fees posted" : "no fees posted", st.fees, {
      label: `${name} total fees`,
    });
    const charges = derived(
      sum(st.charges),
      st.charges.length > 0 ? "Σ dated transactions (+charges / −credits)" : "no dated transactions",
      st.charges,
      { label: `${name} net charges` },
    );
    const ending = derived(
      st.balance,
      lastMonth ? `closing balance of ${lastMonth}` : "starting balance (nothing simulated)",
      [debt.balance],
      { label: `${name} ending balance` },
    );
    // Conservation identity; assert it so a bookkeeping bug can never ship silently.
    const identity = sumCents([debt.balance.value, interest.value, backInterest.value, fees.value, charges.value, -st.balance]);
    if (identity !== st.paidCents) {
      throw new Error(`engine invariant broken for ${debt.id}: paid ${st.paidCents} ≠ identity ${identity}`);
    }
    const paid = derived(
      st.paidCents,
      "starting balance + interest + back interest + fees + charges − ending balance",
      [debt.balance, interest, backInterest, fees, charges, ending],
      { label: `${name} total paid` },
    );
    return {
      debtId: debt.id,
      payoffMonth: st.hadRow && st.balance <= 0 ? st.payoffMonth : null,
      interest,
      backInterest,
      fees,
      charges,
      paid,
      startingCents: debt.balance.value,
      endingCents: st.balance,
    };
  });

  const total = (pick: (d: DebtTotals) => Resolved<Cents>, label: string) => {
    const parts = perDebt.map(pick);
    return derived(sum(parts), `Σ over ${parts.length} debts`, parts, { label });
  };
  const savingsMonths = months.filter((m) => m.savingsDepositCents > 0).length;
  const totals = {
    totalInterest: total((d) => d.interest, "Total interest"),
    totalBackInterest: total((d) => d.backInterest, "Total deferred (back) interest"),
    totalFees: total((d) => d.fees, "Total fees"),
    totalCharges: total((d) => d.charges, "Total net charges"),
    totalPaid: total((d) => d.paid, "Total paid"),
    totalSavingsDeposits: derived(
      sumCents(months.map((m) => m.savingsDepositCents)),
      `Σ budget left after all debts were paid (${savingsMonths} months)`,
      [plan.monthlyBudget],
      { label: "Total to savings (after debts)" },
    ),
  };
  const efMonths = months.filter((m) => m.efDepositCents > 0).length;
  const totalEfDeposits = derived(
    sumCents(months.map((m) => m.efDepositCents)),
    `Σ deposits toward the emergency-fund floor (${efMonths} months)`,
    [sav.floor, plan.monthlyBudget],
    { label: "Total to the emergency fund" },
  );
  const totalSavingsInterest = derived(
    sumCents(months.map((m) => m.savingsInterestCents)),
    `Σ monthly savings interest (opening savings × rate ÷ 12, ${n} months)`,
    [sav.start, sav.apy],
    { label: "Total savings interest" },
  );
  const endingCents = sumCents([
    sav.start.value,
    totalEfDeposits.value,
    totals.totalSavingsDeposits.value,
    totalSavingsInterest.value,
  ]);
  if (endingCents !== sav.balance) {
    throw new Error(`engine invariant broken for savings: ending ${sav.balance} ≠ identity ${endingCents}`);
  }
  const endingSavings = derived(
    endingCents,
    "savings at start + emergency-fund deposits + savings deposits + savings interest",
    [sav.start, totalEfDeposits, totals.totalSavingsDeposits, totalSavingsInterest],
    { label: "Savings at end" },
  );

  const allClear = states.every((s) => s.balance <= 0);
  let payoffMonth: Month | null = null;
  if (!capped && allClear && n > 0) {
    for (const d of perDebt) {
      if (d.payoffMonth !== null && (payoffMonth === null || compareMonths(d.payoffMonth, payoffMonth) > 0)) {
        payoffMonth = d.payoffMonth;
      }
    }
  }

  return {
    startMonth: input.startMonth,
    strategy: effectiveStrategy(plan),
    priority,
    efFloor: sav.floor,
    savingsStart: sav.start,
    months,
    totals: { ...totals, totalEfDeposits, totalSavingsInterest, endingSavings },
    perDebt,
    payoffMonth,
    capped,
  };
}

function validateStrategy(plan: Plan, ids: ReadonlySet<string>): void {
  const lists: Array<[string, readonly string[]]> = [];
  if (plan.order !== undefined) lists.push(["plan.order", plan.order]);
  const s = plan.strategy;
  if (s !== undefined) {
    if (typeof s === "string") {
      if (s !== "avalanche" && s !== "snowball" && s !== "cashflow") throw new RangeError(`unknown strategy "${String(s)}"`);
    } else if (s === null || typeof s !== "object" || !Array.isArray(s.custom)) {
      throw new RangeError("strategy must be avalanche | snowball | cashflow | {custom: string[]}");
    } else {
      lists.push(["strategy.custom", s.custom]);
    }
  }
  for (const [name, list] of lists) {
    const seen = new Set<string>();
    for (const id of list) {
      if (!ids.has(id)) throw new RangeError(`${name} references unknown debt "${id}"`);
      if (seen.has(id)) throw new RangeError(`${name} lists "${id}" twice`);
      seen.add(id);
    }
  }
}

function validate(input: SimInput, plan: Plan, opts: SimOptions): void {
  if (!isValidMonth(input.startMonth)) throw new RangeError(`startMonth "${input.startMonth}" must be YYYY-MM`);
  if (input.actualsThroughMonth !== undefined && !isValidMonth(input.actualsThroughMonth)) {
    throw new RangeError(`actualsThroughMonth "${input.actualsThroughMonth}" must be YYYY-MM`);
  }
  const maxMonths = input.maxMonths ?? DEFAULT_MAX_MONTHS;
  if (!Number.isSafeInteger(maxMonths) || maxMonths < 0) throw new RangeError("maxMonths must be a non-negative integer");
  const ids = new Set<string>();
  for (const d of input.debts) {
    if (ids.has(d.id)) throw new RangeError(`duplicate debt id "${d.id}"`);
    ids.add(d.id);
    assertNonNegativeCents(d.balance.value, `debt ${d.id} balance`);
    assertNonNegativeBps(d.apr.value, `debt ${d.id} APR`);
    const r = d.minPayment;
    if (r.kind === "fixed") assertNonNegativeCents(r.amountCents, `debt ${d.id} fixed minimum`);
    else {
      assertNonNegativeBps(r.pctBps, `debt ${d.id} minimum %`);
      assertNonNegativeCents(r.floorCents, `debt ${d.id} minimum floor`);
    }
    validatePromo(d);
  }
  for (const t of input.txns ?? []) {
    if (!ids.has(t.debtId)) throw new RangeError(`txn ${t.id} references unknown debt "${t.debtId}"`);
    parseDate(t.date);
    assertCents(t.amountCents, `txn ${t.id} amount`);
  }
  assertNonNegativeCents(plan.monthlyBudget.value, "monthly budget");
  validateStrategy(plan, ids);
  if (input.throughMonth !== undefined && !isValidMonth(input.throughMonth)) {
    throw new RangeError(`throughMonth "${input.throughMonth}" must be YYYY-MM`);
  }
  if (input.monthlyExpenses !== undefined) assertNonNegativeCents(input.monthlyExpenses.value, "monthly expenses");
  if (input.savingsStart !== undefined) assertNonNegativeCents(input.savingsStart.value, "savings start");
  if (input.savingsApy !== undefined) assertNonNegativeBps(input.savingsApy.value, "savings rate");
  if (plan.efFloor !== undefined) assertNonNegativeCents(plan.efFloor.value, "emergency-fund floor");
  for (const t of opts.priority ?? []) {
    if (!ids.has(t.debtId)) throw new RangeError(`priority target references unknown debt "${t.debtId}"`);
    if (!isValidMonth(t.untilMonth)) throw new RangeError(`priority target untilMonth "${t.untilMonth}" must be YYYY-MM`);
  }
}
