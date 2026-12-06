/**
 * Plan comparison and goal solvers (E5). All pure; every reported number is a
 * `derived` Resolved with math.
 *
 * "Interest" in every comparison = total interest + deferred back interest, for
 * the strategy WITH the promo-cliff guard (runStrategy), i.e. the plan the user
 * would actually follow. A capped run (month cap hit with debt left) ranks after
 * every uncapped run, because its interest is truncated, not lower.
 *
 * Budget solvers (payoffByDate, saveByDate) binary-search whole cents. The
 * invariant "lo misses, hi meets" gives: the answer meets the goal and
 * answer − 1¢ misses it. A candidate budget must also cover every month's
 * minimums (no budgetShortfall), since minimums are paid regardless. The search
 * first doubles an upper bound from a starting guess up to `maxBudgetCents`
 * (default MAX_SEARCH_BUDGET_CENTS); if even that bound misses, the answer is null
 * with the reason and the bound.
 */
import { compareMonths, isValidMonth, monthsBetween, addMonths, type Month } from "./calendar.js";
import { addCents, assertNonNegativeCents, divHalfEven, sumCents, type Cents } from "./money.js";
import { derived, type Resolved } from "./resolved.js";
import { DEFAULT_MAX_MONTHS } from "./simulate.js";
import { strategyLabel } from "./strategies/order.js";
import { interestWithBack, runStrategy, type PlanRun } from "./strategies/promoGuard.js";
import type { Plan, SimInput, SimTotals, Strategy, StrategyName } from "./types.js";
import { resolveSavingsApy } from "./waterfall.js";

/** $1,000,000,000 a month: the default ceiling for budget searches. */
export const MAX_SEARCH_BUDGET_CENTS: Cents = 100_000_000_000;

export interface StrategySummary {
  strategy: Strategy;
  /** Interest incl. back interest. */
  interest: Resolved<Cents>;
  totals: SimTotals;
  payoffMonth: Month | null;
  capped: boolean;
  promoGuardAdopted: boolean;
}

export interface PayoffPlan {
  /** The plan's strategy (avalanche by default) with the promo-cliff guard. */
  result: PlanRun;
  compare: {
    avalanche: StrategySummary;
    snowball: StrategySummary;
    /** snowball interest − avalanche interest (both incl. back interest). */
    interestDeltaCents: Resolved<Cents>;
  };
}

const NAMED: readonly StrategyName[] = ["avalanche", "snowball", "cashflow"];

function withStrategy(plan: Plan, strategy: Strategy): Plan {
  return { ...plan, strategy };
}

export function summarize(run: PlanRun): StrategySummary {
  return {
    strategy: run.strategy,
    interest: interestWithBack(run, `Interest incl. back interest (${strategyLabel(run.strategy)})`),
    totals: run.totals,
    payoffMonth: run.payoffMonth,
    capped: run.capped,
    promoGuardAdopted: run.promoGuard.value.adopted,
  };
}

const sameStrategy = (a: Strategy, b: Strategy) => typeof a === "string" && a === b;

/** The plan's strategy, plus the avalanche vs snowball comparison. */
export function planPayoff(input: SimInput, plan: Plan): PayoffPlan {
  const result = runStrategy(input, plan);
  const run = (s: StrategyName) => (sameStrategy(result.strategy, s) ? result : runStrategy(input, withStrategy(plan, s)));
  const avalanche = summarize(run("avalanche"));
  const snowball = summarize(run("snowball"));
  const interestDeltaCents = derived(
    snowball.interest.value - avalanche.interest.value,
    "snowball interest − avalanche interest (each incl. back interest, with the promo-cliff guard)",
    [snowball.interest, avalanche.interest],
    { label: "Extra interest paid with snowball instead of avalanche" },
  );
  return { result, compare: { avalanche, snowball, interestDeltaCents } };
}

// ---------------------------------------------------------------------------
// leastInterest / freeCashSoonest
// ---------------------------------------------------------------------------

export interface LeastInterestAnswer {
  strategy: Resolved<StrategyName>;
  interest: Resolved<Cents>;
  result: PlanRun;
  candidates: StrategySummary[];
}

function runAll(input: SimInput, plan: Plan): PlanRun[] {
  return NAMED.map((s) => runStrategy(input, withStrategy(plan, s)));
}

/** The named strategy (with the promo guard) with the least interest; ties → avalanche, then snowball. */
export function leastInterest(input: SimInput, plan: Plan): LeastInterestAnswer {
  const runs = runAll(input, plan);
  const sums = runs.map(summarize);
  let best = 0;
  for (let i = 1; i < runs.length; i++) {
    const a = sums[i]!;
    const b = sums[best]!;
    if (Number(a.capped) < Number(b.capped) || (a.capped === b.capped && a.interest.value < b.interest.value)) best = i;
  }
  const name = NAMED[best]!;
  const listing = sums.map((s, i) => `${NAMED[i]} ${s.interest.value}¢${s.capped ? " (capped)" : ""}`).join(", ");
  const formula = `least interest incl. back interest among ${listing}; ties → avalanche, capped runs rank last`;
  const interests = sums.map((s) => s.interest);
  return {
    strategy: derived(name, formula, interests, { label: "Strategy with the least interest" }),
    interest: derived(sums[best]!.interest.value, `interest of ${name} (the minimum: ${listing})`, interests, {
      label: "Least total interest",
    }),
    result: runs[best]!,
    candidates: sums,
  };
}

export interface FreeCashCandidate {
  strategy: StrategyName;
  /** Earliest month a debt is paid off (and stays paid), or null. */
  firstPayoffMonth: Resolved<Month | null>;
  /** Minimum payment(s) no longer due after that month. */
  freedCents: Resolved<Cents>;
  interest: Resolved<Cents>;
  capped: boolean;
}

export interface FreeCashAnswer {
  strategy: Resolved<StrategyName>;
  month: Resolved<Month | null>;
  freedCents: Resolved<Cents>;
  result: PlanRun;
  candidates: FreeCashCandidate[];
}

/**
 * Freed minimum for a debt paid off in `payoff`: the minimum due in the month
 * before (the last full minimum; its row had a balance left, so it was not capped
 * at the amount owed). If the debt has no row that month (paid off in the first
 * month, or re-charged after a $0 gap), the payoff month's own minimum.
 */
function freedFor(run: PlanRun, input: SimInput, debtId: string, payoff: Month): Resolved<Cents> {
  const debt = input.debts.find((d) => d.id === debtId)!;
  const prev = addMonths(payoff, -1);
  const rowIn = (m: Month) => run.months.find((x) => x.month === m)?.debts.find((d) => d.debtId === debtId);
  const before = rowIn(prev);
  const row = before ?? rowIn(payoff)!;
  const when = before ? prev : payoff;
  return derived(row.minPaymentCents, `${debt.name} minimum payment due ${when} (no longer due once paid off in ${payoff})`, [debt.balance], {
    label: `${debt.name} freed minimum`,
  });
}

function freeCashCandidate(name: StrategyName, run: PlanRun, input: SimInput): FreeCashCandidate {
  const interest = interestWithBack(run, `Interest incl. back interest (${name})`);
  const paid = run.perDebt.filter((d) => d.payoffMonth !== null);
  let first: Month | null = null;
  for (const d of paid) if (first === null || compareMonths(d.payoffMonth!, first) < 0) first = d.payoffMonth;
  const freedParts = first === null ? [] : paid.filter((d) => d.payoffMonth === first).map((d) => freedFor(run, input, d.debtId, first!));
  const freed = derived(
    sumCents(freedParts.map((f) => f.value)),
    first === null ? `no debt is paid off under ${name}` : `Σ minimums freed by debts paid off in ${first}`,
    freedParts,
    { label: `Monthly cash freed (${name})` },
  );
  const month = derived<Month | null>(
    first,
    first === null ? `no debt is paid off under ${name}` : `earliest debt payoff month under ${name}`,
    run.perDebt.map((d) => d.paid),
    { label: `First payoff month (${name})` },
  );
  return { strategy: name, firstPayoffMonth: month, freedCents: freed, interest, capped: run.capped };
}

/**
 * freeCashSoonest's ranking: true when `a` beats `b`. Earliest first payoff
 * (null = never, last); then larger freed minimum; then uncapped before capped
 * (a capped run's interest is truncated, not lower); then lower interest.
 */
export function freeCashBetter(a: FreeCashCandidate, b: FreeCashCandidate): boolean {
  const am = a.firstPayoffMonth.value;
  const bm = b.firstPayoffMonth.value;
  if (am !== bm) {
    if (am === null) return false;
    if (bm === null) return true;
    return compareMonths(am, bm) < 0;
  }
  if (a.freedCents.value !== b.freedCents.value) return a.freedCents.value > b.freedCents.value;
  if (a.capped !== b.capped) return !a.capped;
  return a.interest.value < b.interest.value;
}

/**
 * The named strategy whose FIRST debt payoff comes earliest; ties → larger freed
 * minimum, then uncapped before capped, then lower interest, then
 * avalanche/snowball/cashflow order.
 */
export function freeCashSoonest(input: SimInput, plan: Plan): FreeCashAnswer {
  const runs = runAll(input, plan);
  const cands = runs.map((r, i) => freeCashCandidate(NAMED[i]!, r, input));
  let best = 0;
  for (let i = 1; i < cands.length; i++) if (freeCashBetter(cands[i]!, cands[best]!)) best = i;
  const c = cands[best]!;
  const listing = cands
    .map(
      (x) =>
        `${x.strategy} ${x.firstPayoffMonth.value ?? "never"} frees ${x.freedCents.value}¢ (interest ${x.interest.value}¢${x.capped ? ", capped" : ""})`,
    )
    .join(", ");
  const inputs = cands.flatMap((x) => [x.firstPayoffMonth, x.freedCents, x.interest]);
  return {
    strategy: derived(
      c.strategy,
      `earliest first payoff, then larger freed minimum, then uncapped before capped, then lower interest: ${listing}`,
      inputs,
      { label: "Strategy that frees cash soonest" },
    ),
    month: derived(c.firstPayoffMonth.value, `first payoff month under ${c.strategy}`, [c.firstPayoffMonth], {
      label: "First debt paid off",
    }),
    freedCents: derived(c.freedCents.value, `monthly minimum freed under ${c.strategy}`, [c.freedCents], {
      label: "Monthly cash freed",
    }),
    result: runs[best]!,
    candidates: cands,
  };
}

// ---------------------------------------------------------------------------
// Budget solvers
// ---------------------------------------------------------------------------

export interface SolverOptions {
  /** Highest monthly budget the search will try. Default MAX_SEARCH_BUDGET_CENTS. */
  maxBudgetCents?: Cents;
}

export type BudgetAnswer<Extra> =
  | ({ found: true; budgetCents: Resolved<Cents>; result: PlanRun; searchBoundCents: Cents } & Extra)
  | { found: false; budgetCents: null; reason: string; searchBoundCents: Cents };

interface SearchSpec {
  goal: string;
  input: SimInput;
  plan: Plan;
  meets: (r: PlanRun) => boolean;
  startHi: Cents;
  maxBudget: Cents;
}

type SearchOut = { ok: true; budget: Cents; lo: Cents; hi0: Cents } | { ok: false; bound: Cents };

function candidatePlan(plan: Plan, budget: Cents, goal: string): Plan {
  return { ...plan, monthlyBudget: derived(budget, `candidate monthly budget (search: ${goal})`, []) };
}

function search(spec: SearchSpec): SearchOut {
  const test = (b: Cents) => spec.meets(runStrategy(spec.input, candidatePlan(spec.plan, b, spec.goal)));
  if (test(0)) return { ok: true, budget: 0, lo: 0, hi0: 0 };
  let lo = 0; // misses
  let hi = Math.min(Math.max(1, spec.startHi), spec.maxBudget);
  while (!test(hi)) {
    if (hi >= spec.maxBudget) return { ok: false, bound: spec.maxBudget };
    lo = hi;
    hi = Math.min(hi * 2, spec.maxBudget);
  }
  const hi0 = hi;
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (test(mid)) hi = mid;
    else lo = mid;
  }
  return { ok: true, budget: hi, lo: hi - 1, hi0 };
}

/** Search outcome text for Show-the-math; a $0 answer has no "−1¢" to miss. */
function searchOutcome(out: { budget: Cents; hi0: Cents }): string {
  if (out.budget === 0) return "0¢ already meets it (no search needed)";
  return `${out.budget}¢ meets it, ${out.budget - 1}¢ misses (binary search in whole cents, bound ${out.hi0}¢)`;
}

function horizon(input: SimInput, targetMonth: Month): { n: number } | { reason: string } {
  if (!isValidMonth(targetMonth)) throw new RangeError(`targetMonth "${targetMonth}" must be YYYY-MM`);
  const n = monthsBetween(input.startMonth, targetMonth) + 1;
  if (n <= 0) return { reason: `target month ${targetMonth} is before the first simulated month ${input.startMonth}` };
  const cap = input.maxMonths ?? DEFAULT_MAX_MONTHS;
  if (n > cap) return { reason: `target month ${targetMonth} is ${n} months out, beyond the ${cap}-month simulation cap` };
  return { n };
}

const noShortfall = (r: PlanRun) => r.months.every((m) => m.budgetShortfallCents === 0);

function knownOwed(input: SimInput, targetMonth: Month): Cents {
  let s = sumCents(input.debts.map((d) => d.balance.value));
  for (const t of input.txns ?? []) {
    if (t.amountCents > 0 && t.date.slice(0, 7) <= targetMonth) s = addCents(s, t.amountCents);
  }
  return s;
}

function answerInputs(input: SimInput, run: PlanRun, withSavingsRate = false): Resolved<unknown>[] {
  const base: Resolved<unknown>[] = [...input.debts.flatMap((d) => [d.balance, d.apr]), run.efFloor, run.savingsStart];
  // The savings rate changes how fast savings reach a target, so it is an input of saveByDate's answer.
  return withSavingsRate ? [...base, resolveSavingsApy(input)] : base;
}

/**
 * Smallest monthly budget (whole cents) under the plan's strategy (with the
 * promo guard) that has every debt at $0 by the end of `targetMonth` without
 * any month short of minimums. `result` is the verified ledger through
 * targetMonth (the simulation stops there).
 */
export function payoffByDate(
  input: SimInput,
  plan: Plan,
  targetMonth: Month,
  opts: SolverOptions = {},
): BudgetAnswer<Record<never, never>> {
  const maxBudget = assertNonNegativeCents(opts.maxBudgetCents ?? MAX_SEARCH_BUDGET_CENTS, "maxBudgetCents");
  const h = horizon(input, targetMonth);
  if ("reason" in h) return { found: false, budgetCents: null, reason: h.reason, searchBoundCents: maxBudget };
  const capped: SimInput = { ...input, maxMonths: h.n };
  delete capped.throughMonth;
  const goal = `every debt $0 by the end of ${targetMonth}`;
  const meets = (r: PlanRun) => noShortfall(r) && r.perDebt.every((d) => d.endingCents <= 0);
  const out = search({ goal, input: capped, plan, meets, startHi: knownOwed(input, targetMonth), maxBudget });
  if (!out.ok) {
    return {
      found: false,
      budgetCents: null,
      reason: `even the search bound of ${out.bound}¢ a month does not have ${goal}`,
      searchBoundCents: out.bound,
    };
  }
  const probe = runStrategy(capped, candidatePlan(plan, out.budget, goal));
  const budgetCents = derived(
    out.budget,
    `smallest monthly budget with ${goal} and every minimum covered, under ${strategyLabel(probe.strategy)} with the promo-cliff guard: ` +
      searchOutcome(out),
    answerInputs(input, probe),
    { label: `Monthly amount to be debt-free by ${targetMonth}` },
  );
  const result = runStrategy(capped, { ...plan, monthlyBudget: budgetCents });
  return { found: true, budgetCents, result, searchBoundCents: maxBudget };
}

/**
 * Smallest monthly budget (whole cents) under the waterfall such that savings
 * reach `targetCents` by the end of `targetMonth`, with every minimum covered.
 * Also reports the implied average monthly deposit (EF + savings deposits
 * through targetMonth ÷ months).
 */
export function saveByDate(
  input: SimInput,
  plan: Plan,
  targetCents: Cents,
  targetMonth: Month,
  opts: SolverOptions = {},
): BudgetAnswer<{ impliedMonthlyDepositCents: Resolved<Cents>; totalDepositsCents: Resolved<Cents> }> {
  assertNonNegativeCents(targetCents, "savings target");
  const maxBudget = assertNonNegativeCents(opts.maxBudgetCents ?? MAX_SEARCH_BUDGET_CENTS, "maxBudgetCents");
  const h = horizon(input, targetMonth);
  if ("reason" in h) return { found: false, budgetCents: null, reason: h.reason, searchBoundCents: maxBudget };
  const horizonInput: SimInput = { ...input, maxMonths: h.n, throughMonth: targetMonth };
  const goal = `savings ≥ ${targetCents}¢ by the end of ${targetMonth}`;
  const savingsAt = (r: PlanRun) => r.months.find((m) => m.month === targetMonth)?.savingsBalanceCents ?? -1;
  const meets = (r: PlanRun) => noShortfall(r) && savingsAt(r) >= targetCents;
  const startHi = addCents(targetCents, knownOwed(input, targetMonth));
  const out = search({ goal, input: horizonInput, plan, meets, startHi, maxBudget });
  if (!out.ok) {
    return {
      found: false,
      budgetCents: null,
      reason: `even the search bound of ${out.bound}¢ a month does not reach ${goal}`,
      searchBoundCents: out.bound,
    };
  }
  const probe = runStrategy(horizonInput, candidatePlan(plan, out.budget, goal));
  const budgetCents = derived(
    out.budget,
    `smallest monthly budget with ${goal} and every minimum covered (waterfall: minimums → emergency fund → debts → savings): ` +
      searchOutcome(out),
    answerInputs(input, probe, true),
    { label: `Monthly amount to save ${targetCents}¢ by ${targetMonth}` },
  );
  const result = runStrategy(horizonInput, { ...plan, monthlyBudget: budgetCents });
  const totalDepositsCents = derived(
    addCents(result.totals.totalEfDeposits.value, result.totals.totalSavingsDeposits.value),
    `emergency-fund deposits + savings deposits through ${targetMonth}`,
    [result.totals.totalEfDeposits, result.totals.totalSavingsDeposits],
    { label: "Total deposited to savings" },
  );
  const impliedMonthlyDepositCents = derived(
    divHalfEven(totalDepositsCents.value, h.n),
    `total deposited ÷ ${h.n} months (half-even)`,
    [totalDepositsCents],
    { label: "Implied monthly deposit" },
  );
  return { found: true, budgetCents, result, searchBoundCents: maxBudget, impliedMonthlyDepositCents, totalDepositsCents };
}
