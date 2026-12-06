/**
 * Ask only when it matters (E6).
 *
 * `findAsks(input, plan)` lists the `assumed` values (with a `range`) whose
 * uncertainty would change the answer, ranked by impact. Pure, deterministic,
 * JSON in / JSON out.
 *
 * Discovery (de-duplicated by what the assumption describes, i.e. its path):
 * - Input level: walk SimInput + Plan for assumed values that carry a range
 *   (`debt:<id>:apr`, `debt:<id>:balance`, `debt:<id>:promo.aprBps`,
 *   `debt:<id>:promo.transferFeeBps`, `debt:<id>:promo.shadowAccruedBefore`,
 *   `input:monthlyExpenses`, `input:savingsStart`, `input:savingsApy`,
 *   `plan:monthlyBudget`, `plan:efFloor`).
 * - Ledger level: walk the math trees (math.inputs) of the plan's own run
 *   (planPayoff's result, i.e. runStrategy) and leastInterest's run for assumed
 *   values with a range. A node that IS an input value (same object) maps to its
 *   input path. A past-cycle balance basis (interest.ts BASIS_LABEL, the
 *   constant-balance guess for an observed cycle without dated txns) maps to
 *   `basis:<debtId>:<month>:<interest|shadow>`. Any other assumed-with-range
 *   node cannot be varied from here and is skipped.
 *
 * Measuring (baseline = leastInterest(input, plan): its pick, its interest incl.
 * back interest, its payoff month, i.e. the recommended plan):
 * - Input-level assumption: re-run leastInterest with the value at range.lo and
 *   at range.hi, everything else held at baseline. Exactly 2 re-runs each.
 * - Balance basis: closed form, no re-run. Only that cycle's interest depends
 *   on the basis, so Δ = (interest at hi) − (interest at lo), both
 *   balance × APR ÷ 365 × days rounded half-even like the ledger
 *   (constBalanceInterest). First-order: the knock-on effect of that cycle's
 *   interest on later balances is ignored (it is Δ × later monthly rates,
 *   cents on a $25 threshold). The strategy and payoff month are taken as
 *   unchanged. A deferred promo's shadow cycle counts only when that debt's
 *   back interest actually posted in the run. When a basis appears in both
 *   runs, the larger |Δ| is kept. The ledger's value is the hi end, so
 *   atHi = baseline and atLo = baseline − Δ.
 *
 * Emit an Ask only if, at lo or at hi: the recommended strategy changes, OR the
 * payoff month moves by more than `payoffMonthTolerance` months (paid off vs
 * never counts as a move), OR total interest moves by ≥ `interestThresholdCents`
 * (and by more than 0). Otherwise stay silent.
 *
 * Rank: impactCents (max |Δ total interest| over lo/hi) desc, ties → id asc.
 *
 * Cost: one runStrategy (plan's own run) + one leastInterest (baseline), then
 * 2 leastInterest per input-level assumption and O(1) per balance basis. One
 * leastInterest = 3 runStrategy, and one runStrategy = 1 + D simulate (D
 * deferred promos). Total ≈ (1 + 3(1 + 2A))(1 + D) simulate calls for A
 * input-level assumptions, plus a linear walk over the two runs' math trees.
 *
 * Show-the-math in an Ask is deliberately shallow: the re-run totals are
 * derived values whose formula names the re-run, with the varied end of the
 * range as input; the full re-run ledgers are not embedded (re-run
 * leastInterest with that value to see them).
 */
import { monthsBetween, type Month } from "./calendar.js";
import { leastInterest } from "./goals.js";
import { BASIS_LABEL, constBalanceInterest } from "./interest.js";
import { assertNonNegativeCents, type Bps, type Cents } from "./money.js";
import { assumed, derived, type AssumedResolved, type DerivedResolved, type Resolved } from "./resolved.js";
import { runStrategy, type PlanRun } from "./strategies/promoGuard.js";
import type { Debt, Plan, Promo, SimInput, StrategyName } from "./types.js";

export const DEFAULT_ASK_INTEREST_THRESHOLD_CENTS: Cents = 2500;
export const DEFAULT_ASK_PAYOFF_MONTH_TOLERANCE = 1;

/** Label of the value returned by unknownApr(). */
export const UNKNOWN_APR_LABEL = "APR not on file — assumed typical card rate";

/**
 * A card APR that is not on file: assumed 24.00%, could be 10.00%–36.00%.
 * 24% sits near the average US card rate on accounts that pay interest; 10% is
 * a low credit-union / promo-free floor; 36% covers store and subprime cards.
 */
export function unknownApr(): AssumedResolved<Bps> {
  return assumed(2400, { label: UNKNOWN_APR_LABEL, range: { lo: 1000, hi: 3600 } });
}

export interface FindAsksOptions {
  /** Emit when total interest moves by at least this much. Default 2500 ($25). */
  interestThresholdCents?: Cents;
  /** Emit when the payoff month moves by MORE than this many months. Default 1. */
  payoffMonthTolerance?: number;
}

export type AskReason = "strategy" | "payoffMonth" | "interest";

export interface AskOutcome {
  /** leastInterest's pick. */
  strategy: StrategyName;
  /** Month every debt is paid off under that pick, or null. */
  payoffMonth: Month | null;
  /** That pick's interest incl. back interest. */
  totalInterest: Resolved<Cents>;
  capped: boolean;
}

export interface AskTarget {
  debtId?: string;
  /** Input path below the debt (or the SimInput / Plan), e.g. "apr", "promo.aprBps", "monthlyExpenses", "plan.monthlyBudget", "txns". */
  field: string;
  /** Balance-basis asks: the cycle whose transactions would settle it. */
  month?: Month;
}

export interface Ask {
  /** Stable, from the path: "debt:<id>:apr", "input:monthlyExpenses", "plan:monthlyBudget", "basis:<debtId>:<month>:interest". */
  id: string;
  kind: "input" | "balanceBasis";
  /** How the impact was measured. */
  method: "rerun" | "closedForm";
  label: string;
  question: string;
  target: AskTarget;
  /** The assumed value as found (value + range). */
  assumption: Resolved<number>;
  /** max |Δ total interest| over lo/hi vs the baseline. */
  impactCents: Resolved<Cents>;
  reasons: AskReason[];
  atLo: AskOutcome;
  atHi: AskOutcome;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

function fmtCents(c: Cents): string {
  const neg = c < 0;
  const abs = Math.abs(c);
  const dollars = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}$${dollars}.${(abs % 100).toString().padStart(2, "0")}`;
}

function fmtBps(b: Bps): string {
  const neg = b < 0;
  const abs = Math.abs(b);
  return `${neg ? "-" : ""}${Math.floor(abs / 100)}.${(abs % 100).toString().padStart(2, "0")}%`;
}

type Unit = "cents" | "bps";
const fmt = (u: Unit, v: number) => (u === "cents" ? fmtCents(v) : fmtBps(v));

// ---------------------------------------------------------------------------
// Input-level sites
// ---------------------------------------------------------------------------

interface InputSite {
  id: string;
  label: string;
  /** Question stem; " We assumed X (could be lo–hi)." is appended. */
  stem: string;
  target: AskTarget;
  unit: Unit;
  value: Resolved<number>;
  set: (input: SimInput, plan: Plan, v: Resolved<number>) => { input: SimInput; plan: Plan };
}

function hasRange(r: Resolved<unknown> | undefined): r is Resolved<number> & { range: { lo: number; hi: number } } {
  if (r === undefined || r.source !== "assumed" || r.range === undefined) return false;
  const { lo, hi } = r.range as { lo: unknown; hi: unknown };
  return typeof lo === "number" && typeof hi === "number" && !(lo === r.value && hi === r.value);
}

function withDebt(input: SimInput, id: string, f: (d: Debt) => Debt): SimInput {
  return { ...input, debts: input.debts.map((d) => (d.id === id ? f(d) : d)) };
}
function withPromo(input: SimInput, id: string, f: (p: Promo) => Promo): SimInput {
  return withDebt(input, id, (d) => ({ ...d, promo: f(d.promo!) }));
}

function inputSites(input: SimInput, plan: Plan): InputSite[] {
  const out: InputSite[] = [];
  const add = (s: InputSite) => {
    if (hasRange(s.value)) out.push(s);
  };
  for (const d of input.debts) {
    const t = (field: string): AskTarget => ({ debtId: d.id, field });
    add({
      id: `debt:${d.id}:balance`,
      label: `${d.name} balance`,
      stem: `What's the current balance on ${d.name}?`,
      target: t("balance"),
      unit: "cents",
      value: d.balance,
      set: (i, p, v) => ({ input: withDebt(i, d.id, (x) => ({ ...x, balance: v })), plan: p }),
    });
    add({
      id: `debt:${d.id}:apr`,
      label: `${d.name} APR`,
      stem: `What's the APR on ${d.name}?`,
      target: t("apr"),
      unit: "bps",
      value: d.apr,
      set: (i, p, v) => ({ input: withDebt(i, d.id, (x) => ({ ...x, apr: v })), plan: p }),
    });
    const pr = d.promo;
    if (pr?.aprBps !== undefined) {
      add({
        id: `debt:${d.id}:promo.aprBps`,
        label: `${d.name} promo APR`,
        stem: `What's the promo APR on ${d.name}?`,
        target: t("promo.aprBps"),
        unit: "bps",
        value: pr.aprBps,
        set: (i, p, v) => ({ input: withPromo(i, d.id, (x) => ({ ...x, aprBps: v })), plan: p }),
      });
    }
    if (pr?.transferFeeBps !== undefined) {
      add({
        id: `debt:${d.id}:promo.transferFeeBps`,
        label: `${d.name} balance-transfer fee`,
        stem: `What balance-transfer fee does ${d.name} charge?`,
        target: t("promo.transferFeeBps"),
        unit: "bps",
        value: pr.transferFeeBps,
        set: (i, p, v) => ({ input: withPromo(i, d.id, (x) => ({ ...x, transferFeeBps: v })), plan: p }),
      });
    }
    if (pr?.shadowAccruedBefore !== undefined) {
      add({
        id: `debt:${d.id}:promo.shadowAccruedBefore`,
        label: `${d.name} deferred interest so far`,
        stem: `How much deferred interest has ${d.name}'s promo already built up?`,
        target: t("promo.shadowAccruedBefore"),
        unit: "cents",
        value: pr.shadowAccruedBefore,
        set: (i, p, v) => ({ input: withPromo(i, d.id, (x) => ({ ...x, shadowAccruedBefore: v })), plan: p }),
      });
    }
  }
  if (input.monthlyExpenses !== undefined) {
    add({
      id: "input:monthlyExpenses",
      label: "Monthly expenses",
      stem: "What are your monthly living expenses?",
      target: { field: "monthlyExpenses" },
      unit: "cents",
      value: input.monthlyExpenses,
      set: (i, p, v) => ({ input: { ...i, monthlyExpenses: v }, plan: p }),
    });
  }
  if (input.savingsStart !== undefined) {
    add({
      id: "input:savingsStart",
      label: "Savings at start",
      stem: "How much do you have in savings now?",
      target: { field: "savingsStart" },
      unit: "cents",
      value: input.savingsStart,
      set: (i, p, v) => ({ input: { ...i, savingsStart: v }, plan: p }),
    });
  }
  if (input.savingsApy !== undefined) {
    add({
      id: "input:savingsApy",
      label: "Savings rate",
      stem: "What rate does your savings earn?",
      target: { field: "savingsApy" },
      unit: "bps",
      value: input.savingsApy,
      set: (i, p, v) => ({ input: { ...i, savingsApy: v }, plan: p }),
    });
  }
  add({
    id: "plan:monthlyBudget",
    label: "Monthly budget",
    stem: "How much can you put toward debts each month?",
    target: { field: "plan.monthlyBudget" },
    unit: "cents",
    value: plan.monthlyBudget,
    set: (i, p, v) => ({ input: i, plan: { ...p, monthlyBudget: v } }),
  });
  if (plan.efFloor !== undefined) {
    add({
      id: "plan:efFloor",
      label: "Emergency-fund floor",
      stem: "How big an emergency fund do you want before extra debt payments?",
      target: { field: "plan.efFloor" },
      unit: "cents",
      value: plan.efFloor,
      set: (i, p, v) => ({ input: i, plan: { ...p, efFloor: v } }),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Math-tree walk
// ---------------------------------------------------------------------------

export interface FoundAssumption {
  node: Resolved<number>;
  /** The derived value whose math.inputs lists it, or null (found outside a math tree). */
  parent: DerivedResolved<unknown> | null;
}

/**
 * Every `assumed` Resolved with a range reachable from `root`, with the derived
 * value whose math.inputs lists it. Linear in distinct objects (shared nodes
 * are visited once; the first parent seen wins).
 */
export function collectAssumptions(root: unknown): FoundAssumption[] {
  const out: FoundAssumption[] = [];
  const seenNode = new Set<object>();
  const seen = new Set<object>();
  const note = (v: unknown, parent: DerivedResolved<unknown> | null) => {
    if (v === null || typeof v !== "object" || seenNode.has(v)) return;
    const r = v as Resolved<unknown>;
    if (hasRange(r)) {
      seenNode.add(v);
      out.push({ node: r, parent });
    }
  };
  const walk = (v: unknown) => {
    if (v === null || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) {
      for (const x of v) walk(x);
      return;
    }
    const o = v as Record<string, unknown>;
    if (o.source === "derived") {
      const d = o as unknown as DerivedResolved<unknown>;
      for (const inp of d.math.inputs) note(inp, d);
    } else {
      note(o, null);
    }
    for (const k of Object.keys(o)) walk(o[k]);
  };
  walk(root);
  return out;
}

interface CycleRef {
  debtId: string;
  month: Month;
  kind: "interest" | "shadow";
  run: PlanRun;
}

function cycleIndex(run: PlanRun, into: Map<object, CycleRef>): void {
  for (const m of run.months) {
    for (const d of m.debts) {
      into.set(d.interest, { debtId: d.debtId, month: m.month, kind: "interest", run });
      if (d.shadowInterest) into.set(d.shadowInterest, { debtId: d.debtId, month: m.month, kind: "shadow", run });
    }
  }
}

// ---------------------------------------------------------------------------
// Outcomes and triggers
// ---------------------------------------------------------------------------

interface Outcome {
  strategy: StrategyName;
  payoffMonth: Month | null;
  interest: Cents;
  capped: boolean;
}

function evaluate(input: SimInput, plan: Plan): Outcome {
  const li = leastInterest(input, plan);
  return { strategy: li.strategy.value, payoffMonth: li.result.payoffMonth, interest: li.interest.value, capped: li.result.capped };
}

function payoffMoved(a: Month | null, b: Month | null, tol: number): boolean {
  if (a === null || b === null) return a !== b;
  return Math.abs(monthsBetween(a, b)) > tol;
}

function reasonsFor(base: Outcome, ends: readonly Outcome[], threshold: Cents, tol: number): AskReason[] {
  const r: AskReason[] = [];
  if (ends.some((e) => e.strategy !== base.strategy)) r.push("strategy");
  if (ends.some((e) => payoffMoved(base.payoffMonth, e.payoffMonth, tol))) r.push("payoffMonth");
  if (ends.some((e) => e.interest !== base.interest && Math.abs(e.interest - base.interest) >= threshold)) r.push("interest");
  return r;
}

function rangeText(u: Unit, a: Resolved<number> & { range: { lo: number; hi: number } }): string {
  return `We assumed ${fmt(u, a.value)} (could be ${fmt(u, a.range.lo)}–${fmt(u, a.range.hi)})`;
}

// ---------------------------------------------------------------------------
// findAsks
// ---------------------------------------------------------------------------

export function findAsks(input: SimInput, plan: Plan, opts: FindAsksOptions = {}): Ask[] {
  const threshold = assertNonNegativeCents(opts.interestThresholdCents ?? DEFAULT_ASK_INTEREST_THRESHOLD_CENTS, "interestThresholdCents");
  const tol = opts.payoffMonthTolerance ?? DEFAULT_ASK_PAYOFF_MONTH_TOLERANCE;
  if (!Number.isSafeInteger(tol) || tol < 0) throw new RangeError(`payoffMonthTolerance must be an integer >= 0 (got ${tol})`);

  const li = leastInterest(input, plan);
  const planRun = runStrategy(input, plan);
  const base: Outcome = {
    strategy: li.strategy.value,
    payoffMonth: li.result.payoffMonth,
    interest: li.interest.value,
    capped: li.result.capped,
  };
  const baseInterest = derived(
    base.interest,
    `least total interest incl. back interest at the baseline (leastInterest picks ${base.strategy})`,
    [],
    { label: "Baseline total interest" },
  );
  const baseOutcome: AskOutcome = {
    strategy: base.strategy,
    payoffMonth: base.payoffMonth,
    totalInterest: baseInterest,
    capped: base.capped,
  };

  // Discover: input sites, plus whatever the two runs' math trees hold.
  const sites = inputSites(input, plan);
  const byNode = new Map<object, InputSite>(sites.map((s) => [s.value, s]));
  const cycles = new Map<object, CycleRef>();
  cycleIndex(planRun, cycles);
  cycleIndex(li.result, cycles);
  const found = [...collectAssumptions(planRun), ...collectAssumptions(li.result)];

  const asks: Ask[] = [];

  // Input-level: 2 re-runs each.
  for (const s of sites) {
    const a = s.value as Resolved<number> & { range: { lo: number; hi: number } };
    const at = (v: number, end: "low" | "high"): { o: Outcome; ao: AskOutcome } => {
      const node = assumed(v, { label: `${s.label} at the ${end} end of its range`, from: a.from ?? [] });
      const { input: i2, plan: p2 } = s.set(input, plan, node);
      const o = evaluate(i2, p2);
      const totalInterest = derived(
        o.interest,
        `least total interest incl. back interest, leastInterest re-run with ${s.label} = ${fmt(s.unit, v)} (picks ${o.strategy}), everything else at baseline`,
        [node],
        { label: `Total interest if ${s.label} is ${fmt(s.unit, v)}` },
      );
      return { o, ao: { strategy: o.strategy, payoffMonth: o.payoffMonth, totalInterest, capped: o.capped } };
    };
    const lo = at(a.range.lo, "low");
    const hi = at(a.range.hi, "high");
    const reasons = reasonsFor(base, [lo.o, hi.o], threshold, tol);
    if (reasons.length === 0) continue;
    const dLo = Math.abs(lo.o.interest - base.interest);
    const dHi = Math.abs(hi.o.interest - base.interest);
    const impactCents = derived(
      Math.max(dLo, dHi),
      `max(|interest at low − baseline|, |interest at high − baseline|) = max(|${lo.o.interest}¢ − ${base.interest}¢|, |${hi.o.interest}¢ − ${base.interest}¢|)`,
      [a, baseInterest, lo.ao.totalInterest, hi.ao.totalInterest],
      { label: `Interest at stake: ${s.label}` },
    );
    asks.push({
      id: s.id,
      kind: "input",
      method: "rerun",
      label: s.label,
      question: `${s.stem} ${rangeText(s.unit, a)}`,
      target: s.target,
      assumption: a,
      impactCents,
      reasons,
      atLo: lo.ao,
      atHi: hi.ao,
    });
  }

  // Balance basis: closed form, de-duplicated by (debt, month, kind); keep the larger |Δ|.
  const basis = new Map<string, { ref: CycleRef; node: Resolved<number> & { range: { lo: number; hi: number } }; parent: DerivedResolved<unknown>; delta: Cents; hiI: Cents; loI: Cents }>();
  for (const f of found) {
    if (byNode.has(f.node)) continue; // an input value: handled above
    if (f.node.label !== BASIS_LABEL || f.parent === null) continue; // not variable from here
    const ref = cycles.get(f.parent);
    if (!ref) continue;
    const node = f.node as Resolved<number> & { range: { lo: number; hi: number } };
    const [, aprR, daysR] = f.parent.math.inputs as [unknown, Resolved<Bps>, Resolved<number>];
    const hiI = constBalanceInterest(node.range.hi, aprR.value, daysR.value);
    const loI = constBalanceInterest(node.range.lo, aprR.value, daysR.value);
    let delta = hiI - loI;
    if (ref.kind === "shadow") {
      const back = ref.run.perDebt.find((d) => d.debtId === ref.debtId)?.backInterest.value ?? 0;
      if (back <= 0) delta = 0; // shadow interest never posted: no effect on what is paid
    }
    const id = `basis:${ref.debtId}:${ref.month}:${ref.kind}`;
    const prev = basis.get(id);
    if (prev === undefined || Math.abs(delta) > Math.abs(prev.delta)) basis.set(id, { ref, node, parent: f.parent, delta, hiI, loI });
  }
  for (const [id, b] of [...basis.entries()].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) {
    const loEnd: Outcome = { ...base, interest: base.interest - b.delta };
    const reasons = reasonsFor(base, [loEnd, base], threshold, tol);
    if (reasons.length === 0) continue;
    const debt = input.debts.find((d) => d.id === b.ref.debtId)!;
    const what = b.ref.kind === "shadow" ? "deferred (shadow) interest" : "interest";
    const impactCents = derived(
      Math.abs(b.delta),
      `closed form, only ${b.ref.month}'s ${what} depends on it: |${what} at high − at low| = ` +
        `|${b.hiI}¢ − ${b.loI}¢| (balance ${b.node.range.hi}¢ vs ${b.node.range.lo}¢ × APR ÷ 365 × days, each rounded half-even)` +
        (b.ref.kind === "shadow" && b.delta === 0 ? "; back interest never posted, so 0" : ""),
      b.parent.math.inputs,
      { label: `Interest at stake: ${debt.name} balance during ${b.ref.month}` },
    );
    const atLoInterest = derived(
      loEnd.interest,
      `baseline total interest − change in ${b.ref.month}'s ${what} (closed form)`,
      [baseInterest, impactCents],
      { label: `Total interest if ${debt.name}'s ${b.ref.month} balance was at the low end` },
    );
    const label = `${debt.name} balance during ${b.ref.month}${b.ref.kind === "shadow" ? " (deferred interest)" : ""}`;
    asks.push({
      id,
      kind: "balanceBasis",
      method: "closedForm",
      label,
      question:
        `Did ${debt.name}'s balance change during ${b.ref.month}? We assumed it stayed at ${fmtCents(b.node.range.hi)} all cycle ` +
        `(could be as low as ${fmtCents(b.node.range.lo)}); adding that month's transactions settles its interest.`,
      target: { debtId: debt.id, field: "txns", month: b.ref.month },
      assumption: b.node,
      impactCents,
      reasons,
      atLo: { ...baseOutcome, totalInterest: atLoInterest },
      atHi: baseOutcome,
    });
  }

  asks.sort((x, y) => y.impactCents.value - x.impactCents.value || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return asks;
}
