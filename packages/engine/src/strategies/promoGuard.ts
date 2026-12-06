/**
 * Promo-aware override for deferred-interest promos (E4).
 *
 * Run the plan's strategy (the base). Then, for each deferred-promo debt in
 * cliff order (promo.endMonth, then id) that the current best plan leaves with a
 * balance > 0 after its cliff-month payment, simulate ONE override variant that
 * also makes that debt the extra-payment target (ahead of the strategy, after any
 * earlier adopted targets) until it is paid or its cliff month passes. Adopt the
 * variant only if its total interest INCLUDING back interest is strictly lower
 * (and it is not capped where the current best is not). Greedy, deterministic,
 * at most one extra simulate() per deferred promo.
 *
 * The decision is recorded as `promoGuard: Resolved<PromoGuardDecision>`,
 * derived with math whose inputs are the base and every override's interest.
 */
import type { Month } from "../calendar.js";
import { addCents, type Cents } from "../money.js";
import { derived, type Resolved } from "../resolved.js";
import { simulate } from "../simulate.js";
import type { Plan, PriorityTarget, SimInput, SimResult } from "../types.js";
import { strategyLabel } from "./order.js";

export interface PromoGuardCheck {
  debtId: string;
  cliffMonth: Month;
  /** Balance left after the cliff-month payment under the plan being challenged. */
  balanceAtCliffCents: Cents;
  /** Interest incl. back interest of the plan being challenged. */
  baseInterestCents: Cents;
  /** Interest incl. back interest with this debt targeted until its cliff. */
  overrideInterestCents: Cents;
  overrideCapped: boolean;
  adopted: boolean;
}

export interface PromoGuardDecision {
  /** True when at least one override was adopted. */
  adopted: boolean;
  /** Adopted priority targets, in order. */
  targets: PriorityTarget[];
  /** One entry per override simulated (deferred promos left owing at the cliff). */
  checks: PromoGuardCheck[];
  /** Interest incl. back interest: the plain strategy, and the adopted plan. */
  baseInterestCents: Cents;
  chosenInterestCents: Cents;
}

export interface PlanRun extends SimResult {
  promoGuard: Resolved<PromoGuardDecision>;
}

/** Total interest including deferred back interest, derived with math. */
export function interestWithBack(r: SimResult, label: string): Resolved<Cents> {
  return derived(
    addCents(r.totals.totalInterest.value, r.totals.totalBackInterest.value, "interest"),
    "total interest + total deferred (back) interest",
    [r.totals.totalInterest, r.totals.totalBackInterest],
    { label },
  );
}

/** Balance a debt still owes after its cliff-month payment (before back interest); 0 if no row. */
export function balanceAtCliff(r: SimResult, debtId: string, cliff: Month): Cents {
  const row = r.months.find((m) => m.month === cliff)?.debts.find((d) => d.debtId === debtId);
  if (!row) return 0;
  return row.closingCents - (row.backInterest?.value ?? 0);
}

/** Simulate the plan's strategy with the promo-cliff guard. */
export function runStrategy(input: SimInput, plan: Plan): PlanRun {
  const base = simulate(input, plan);
  const name = strategyLabel(base.strategy);
  const baseI = interestWithBack(base, `Interest incl. back interest (${name})`);
  const deferred = input.debts
    .filter((d) => d.promo?.kind === "deferred")
    .sort((a, b) =>
      a.promo!.endMonth < b.promo!.endMonth ? -1 : a.promo!.endMonth > b.promo!.endMonth ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );

  let best: SimResult = base;
  let bestI = baseI;
  const targets: PriorityTarget[] = [];
  const checks: PromoGuardCheck[] = [];
  const inputs: Resolved<Cents>[] = [baseI];
  const steps: string[] = [];
  for (const d of deferred) {
    const cliff = d.promo!.endMonth;
    const owed = balanceAtCliff(best, d.id, cliff);
    if (owed <= 0) continue;
    const trialTargets = [...targets, { debtId: d.id, untilMonth: cliff }];
    const trial = simulate(input, plan, { priority: trialTargets });
    const trialI = interestWithBack(trial, `Interest incl. back interest (${name}, ${d.name} first until ${cliff})`);
    const adopt = !(trial.capped && !best.capped) && trialI.value < bestI.value;
    checks.push({
      debtId: d.id,
      cliffMonth: cliff,
      balanceAtCliffCents: owed,
      baseInterestCents: bestI.value,
      overrideInterestCents: trialI.value,
      overrideCapped: trial.capped,
      adopted: adopt,
    });
    inputs.push(trialI);
    steps.push(
      `${d.name} owes ${owed}¢ at its ${cliff} cliff: override ${trialI.value}¢ ${adopt ? "<" : "≥"} ${bestI.value}¢ → ${adopt ? "adopted" : "kept"}`,
    );
    if (adopt) {
      best = trial;
      bestI = trialI;
      targets.push({ debtId: d.id, untilMonth: cliff });
    }
  }

  const decision: PromoGuardDecision = {
    adopted: targets.length > 0,
    targets,
    checks,
    baseInterestCents: baseI.value,
    chosenInterestCents: bestI.value,
  };
  const formula =
    checks.length === 0
      ? `no deferred-promo balance left at a cliff under ${name}: no override needed`
      : `adopt "pay the deferred-promo debt first until its cliff" only if total interest incl. back interest is strictly lower; ${steps.join("; ")}`;
  return { ...best, promoGuard: derived(decision, formula, inputs, { label: `Promo-cliff guard (${name})` }) };
}
