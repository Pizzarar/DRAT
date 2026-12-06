/**
 * Pure plain-text report renderer for engine demo fixtures (E7).
 *
 * No I/O, no Node imports, no Date.now(), no locale formatting: identical
 * inputs produce byte-for-byte identical reports on every platform.
 */
import {
  SOURCE_REF_KINDS,
  effectiveStrategy,
  findAsks,
  freeCashSoonest,
  interestWithBack,
  isDerived,
  isValidMonth,
  leastInterest,
  payoffByDate,
  planPayoff,
  runStrategy,
  saveByDate,
  strategyLabel,
  summarize,
  type Ask,
  type Bps,
  type Cents,
  type DatedTxn,
  type Debt,
  type DebtMonth,
  type MinPaymentRule,
  type Month,
  type MonthRow,
  type Plan,
  type PlanRun,
  type Promo,
  type PromoKind,
  type Resolved,
  type ResolvedSource,
  type SimInput,
  type SourceRef,
  type SourceRefKind,
  type Strategy,
  type StrategySummary,
} from "../src/index.js";

export const DEFAULT_MAX_LEDGER_ROWS = 24;
export const DEFAULT_MATH_MAX_DEPTH = 4;
export const DEFAULT_MATH_MAX_INPUTS = 4;

export interface DemoSaveByGoal {
  targetCents: Cents;
  month: Month;
}

export interface DemoGoals {
  payoffBy?: Month;
  saveBy?: DemoSaveByGoal;
}

export interface DemoFixture {
  name: string;
  input: SimInput;
  plan: Plan;
  goals?: DemoGoals;
}

export interface ReportOptions {
  /** Show every simulated month instead of truncating at 24 rows. Default false. */
  all?: boolean;
  /** Print the depth-limited Show-the-math tree for total interest. Default false. */
  math?: boolean;
  /** Maximum depth when `math` is true. Default DEFAULT_MATH_MAX_DEPTH (4). */
  mathMaxDepth?: number;
}

// ---------------------------------------------------------------------------
// Money & rate formatting (deterministic, locale-free)
// ---------------------------------------------------------------------------

export function formatMoney(cents: Cents): string {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const rem = String(abs % 100).padStart(2, "0");
  return `${neg ? "-" : ""}$${dollars}.${rem}`;
}

export function formatBps(bps: Bps): string {
  const neg = bps < 0;
  const abs = Math.abs(bps);
  return `${neg ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}%`;
}

// ---------------------------------------------------------------------------
// Fixture validation (pure; catches bad JSON shapes with clear messages)
// ---------------------------------------------------------------------------

const SOURCES: ReadonlySet<string> = new Set<ResolvedSource>(["statement", "user", "derived", "assumed"]);
const REF_KINDS: ReadonlySet<string> = new Set<SourceRefKind>(SOURCE_REF_KINDS);
const PROMO_KINDS: ReadonlySet<string> = new Set<PromoKind>(["deferred", "zero", "reduced"]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function expectRecord(v: unknown, path: string): Record<string, unknown> {
  if (!isRecord(v)) throw new TypeError(`Invalid fixture: ${path} must be a JSON object`);
  return v;
}

function expectNonEmptyString(v: unknown, path: string): string {
  if (typeof v !== "string" || v.trim().length === 0) {
    throw new TypeError(`Invalid fixture: ${path} must be a non-empty string`);
  }
  return v;
}

function expectSafeInt(v: unknown, path: string): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v)) {
    throw new TypeError(`Invalid fixture: ${path} must be a safe integer (got ${String(v)})`);
  }
  return v;
}

function expectMonth(v: unknown, path: string): Month {
  const s = expectNonEmptyString(v, path);
  if (!isValidMonth(s)) throw new RangeError(`Invalid fixture: ${path} "${s}" must be YYYY-MM`);
  return s;
}

function parseSourceRefs(v: unknown, path: string): SourceRef[] {
  if (!Array.isArray(v)) throw new TypeError(`Invalid fixture: ${path} must be an array`);
  return v.map((item, idx) => {
    const o = expectRecord(item, `${path}[${idx}]`);
    const kind = expectNonEmptyString(o.kind, `${path}[${idx}].kind`);
    if (!REF_KINDS.has(kind)) {
      throw new TypeError(`Invalid fixture: ${path}[${idx}].kind "${kind}" is not a valid SourceRefKind`);
    }
    const id = expectNonEmptyString(o.id, `${path}[${idx}].id`);
    return { kind: kind as SourceRefKind, id };
  });
}

function parseResolvedInt(v: unknown, path: string): Resolved<number> {
  const o = expectRecord(v, path);
  const value = expectSafeInt(o.value, `${path}.value`);
  const source = expectNonEmptyString(o.source, `${path}.source`);
  if (!SOURCES.has(source)) {
    throw new TypeError(`Invalid fixture: ${path}.source "${source}" must be statement | user | derived | assumed`);
  }
  let label: string | undefined;
  if (o.label !== undefined) label = expectNonEmptyString(o.label, `${path}.label`);
  let range: { lo: number; hi: number } | undefined;
  if (o.range !== undefined) {
    const r = expectRecord(o.range, `${path}.range`);
    const lo = expectSafeInt(r.lo, `${path}.range.lo`);
    const hi = expectSafeInt(r.hi, `${path}.range.hi`);
    if (lo > hi) throw new RangeError(`Invalid fixture: ${path}.range.lo (${lo}) > hi (${hi})`);
    range = { lo, hi };
  }
  let from: SourceRef[] | undefined;
  if (o.from !== undefined) from = parseSourceRefs(o.from, `${path}.from`);

  if (source === "derived") {
    const m = expectRecord(o.math, `${path}.math`);
    const formula = expectNonEmptyString(m.formula, `${path}.math.formula`);
    if (!Array.isArray(m.inputs)) throw new TypeError(`Invalid fixture: ${path}.math.inputs must be an array`);
    const inputs = m.inputs.map((inp, idx) => parseResolvedInt(inp, `${path}.math.inputs[${idx}]`));
    return {
      value,
      source: "derived",
      math: { formula, inputs },
      ...(label !== undefined ? { label } : {}),
      ...(range !== undefined ? { range } : {}),
      ...(from !== undefined ? { from } : {}),
    };
  }

  if (o.math !== undefined) {
    throw new TypeError(`Invalid fixture: ${path}.math is only valid when source is "derived"`);
  }
  return {
    value,
    source: source as Exclude<ResolvedSource, "derived">,
    ...(label !== undefined ? { label } : {}),
    ...(range !== undefined ? { range } : {}),
    ...(from !== undefined ? { from } : {}),
  };
}

function parseMinPayment(v: unknown, path: string): MinPaymentRule {
  const o = expectRecord(v, path);
  const kind = expectNonEmptyString(o.kind, `${path}.kind`);
  if (kind === "fixed") {
    return { kind: "fixed", amountCents: expectSafeInt(o.amountCents, `${path}.amountCents`) };
  }
  if (kind === "percent" || kind === "percentPlusInterest") {
    return {
      kind,
      pctBps: expectSafeInt(o.pctBps, `${path}.pctBps`),
      floorCents: expectSafeInt(o.floorCents, `${path}.floorCents`),
    };
  }
  throw new TypeError(`Invalid fixture: ${path}.kind "${kind}" must be fixed | percent | percentPlusInterest`);
}

function parsePromo(v: unknown, path: string): Promo {
  const o = expectRecord(v, path);
  const kind = expectNonEmptyString(o.kind, `${path}.kind`);
  if (!PROMO_KINDS.has(kind)) {
    throw new TypeError(`Invalid fixture: ${path}.kind "${kind}" must be deferred | zero | reduced`);
  }
  const out: Promo = {
    kind: kind as PromoKind,
    startMonth: expectMonth(o.startMonth, `${path}.startMonth`),
    endMonth: expectMonth(o.endMonth, `${path}.endMonth`),
  };
  if (o.aprBps !== undefined) out.aprBps = parseResolvedInt(o.aprBps, `${path}.aprBps`);
  if (o.transferFeeBps !== undefined) out.transferFeeBps = parseResolvedInt(o.transferFeeBps, `${path}.transferFeeBps`);
  if (o.shadowAccruedBefore !== undefined) {
    out.shadowAccruedBefore = parseResolvedInt(o.shadowAccruedBefore, `${path}.shadowAccruedBefore`);
  }
  return out;
}

function parseDebt(v: unknown, path: string): Debt {
  const o = expectRecord(v, path);
  const d: Debt = {
    id: expectNonEmptyString(o.id, `${path}.id`),
    name: expectNonEmptyString(o.name, `${path}.name`),
    balance: parseResolvedInt(o.balance, `${path}.balance`),
    apr: parseResolvedInt(o.apr, `${path}.apr`),
    minPayment: parseMinPayment(o.minPayment, `${path}.minPayment`),
  };
  if (o.promo !== undefined) d.promo = parsePromo(o.promo, `${path}.promo`);
  return d;
}

function parseTxn(v: unknown, path: string): DatedTxn {
  const o = expectRecord(v, path);
  return {
    id: expectNonEmptyString(o.id, `${path}.id`),
    debtId: expectNonEmptyString(o.debtId, `${path}.debtId`),
    date: expectNonEmptyString(o.date, `${path}.date`),
    amountCents: expectSafeInt(o.amountCents, `${path}.amountCents`),
  };
}

function parseStrategy(v: unknown, path: string): Strategy {
  if (typeof v === "string") {
    if (v === "avalanche" || v === "snowball" || v === "cashflow") return v;
    throw new RangeError(`Invalid fixture: ${path} "${v}" must be avalanche | snowball | cashflow | {custom: string[]}`);
  }
  const o = expectRecord(v, path);
  if (!Array.isArray(o.custom)) {
    throw new TypeError(`Invalid fixture: ${path}.custom must be an array of debt ids`);
  }
  return { custom: o.custom.map((id, idx) => expectNonEmptyString(id, `${path}.custom[${idx}]`)) };
}

export function validateFixture(raw: unknown): DemoFixture {
  const root = expectRecord(raw, "root");
  const name = expectNonEmptyString(root.name, "name");

  const inp = expectRecord(root.input, "input");
  if (!Array.isArray(inp.debts)) throw new TypeError("Invalid fixture: input.debts must be an array");
  const input: SimInput = {
    startMonth: expectMonth(inp.startMonth, "input.startMonth"),
    debts: inp.debts.map((d, idx) => parseDebt(d, `input.debts[${idx}]`)),
  };
  if (inp.txns !== undefined) {
    if (!Array.isArray(inp.txns)) throw new TypeError("Invalid fixture: input.txns must be an array");
    input.txns = inp.txns.map((t, idx) => parseTxn(t, `input.txns[${idx}]`));
  }
  if (inp.actualsThroughMonth !== undefined) {
    input.actualsThroughMonth = expectMonth(inp.actualsThroughMonth, "input.actualsThroughMonth");
  }
  if (inp.throughMonth !== undefined) {
    input.throughMonth = expectMonth(inp.throughMonth, "input.throughMonth");
  }
  if (inp.maxMonths !== undefined) {
    input.maxMonths = expectSafeInt(inp.maxMonths, "input.maxMonths");
  }
  if (inp.monthlyExpenses !== undefined) {
    input.monthlyExpenses = parseResolvedInt(inp.monthlyExpenses, "input.monthlyExpenses");
  }
  if (inp.savingsStart !== undefined) {
    input.savingsStart = parseResolvedInt(inp.savingsStart, "input.savingsStart");
  }
  if (inp.savingsApy !== undefined) {
    input.savingsApy = parseResolvedInt(inp.savingsApy, "input.savingsApy");
  }

  const pl = expectRecord(root.plan, "plan");
  const plan: Plan = {
    monthlyBudget: parseResolvedInt(pl.monthlyBudget, "plan.monthlyBudget"),
  };
  if (pl.strategy !== undefined) plan.strategy = parseStrategy(pl.strategy, "plan.strategy");
  if (pl.order !== undefined) {
    if (!Array.isArray(pl.order)) throw new TypeError("Invalid fixture: plan.order must be an array");
    plan.order = pl.order.map((id, idx) => expectNonEmptyString(id, `plan.order[${idx}]`));
  }
  if (pl.efFloor !== undefined) plan.efFloor = parseResolvedInt(pl.efFloor, "plan.efFloor");

  let goals: DemoGoals | undefined;
  if (root.goals !== undefined) {
    const g = expectRecord(root.goals, "goals");
    goals = {};
    if (g.payoffBy !== undefined) goals.payoffBy = expectMonth(g.payoffBy, "goals.payoffBy");
    if (g.saveBy !== undefined) {
      const sb = expectRecord(g.saveBy, "goals.saveBy");
      const targetCents = expectSafeInt(sb.targetCents, "goals.saveBy.targetCents");
      if (targetCents < 0) throw new RangeError("Invalid fixture: goals.saveBy.targetCents must be >= 0");
      goals.saveBy = {
        targetCents,
        month: expectMonth(sb.month, "goals.saveBy.month"),
      };
    }
  }

  return { name, input, plan, ...(goals !== undefined ? { goals } : {}) };
}

// ---------------------------------------------------------------------------
// Table helpers
// ---------------------------------------------------------------------------

type Align = "left" | "right";

function renderTable(headers: readonly string[], aligns: readonly Align[], rows: readonly (readonly string[])[]): string[] {
  const widths = headers.map((h, col) => {
    let w = h.length;
    for (const r of rows) {
      const cell = r[col] ?? "";
      if (cell.length > w) w = cell.length;
    }
    return w;
  });

  const fmtRow = (cells: readonly string[]): string => {
    const parts = cells.map((cell, col) => {
      const w = widths[col] ?? cell.length;
      return aligns[col] === "right" ? cell.padStart(w) : cell.padEnd(w);
    });
    return parts.join("  ").trimEnd();
  };

  const divider = widths.map((w) => "-".repeat(w)).join("  ");
  return [fmtRow(headers), divider, ...rows.map(fmtRow)];
}

// ---------------------------------------------------------------------------
// Report sections
// ---------------------------------------------------------------------------

function renderHeader(fixture: DemoFixture, run: PlanRun): string[] {
  const { input, plan } = fixture;
  const strat = strategyLabel(effectiveStrategy(plan));
  const priorityNote =
    run.priority.length > 0
      ? ` (promo-guard priority: ${run.priority.map((p) => `${p.debtId} until ${p.untilMonth}`).join(", ")})`
      : "";
  const lines = [
    `== ${fixture.name} ==`,
    `Start month:    ${input.startMonth}`,
    `Monthly budget: ${formatMoney(plan.monthlyBudget.value)} [${plan.monthlyBudget.source}]`,
    `Strategy:       ${strat}${priorityNote}`,
    `EF floor:       ${formatMoney(run.efFloor.value)} [${run.efFloor.source}] (savings start: ${formatMoney(run.savingsStart.value)} [${run.savingsStart.source}])`,
  ];
  return lines;
}

function rowFlags(row: MonthRow, debtNames: ReadonlyMap<string, string>): string {
  const flags: string[] = [];
  if (row.budgetShortfallCents > 0) {
    flags.push(`SHORTFALL ${formatMoney(row.budgetShortfallCents)}`);
  }
  for (const d of row.debts) {
    const name = debtNames.get(d.debtId) ?? d.debtId;
    if (d.backInterest !== null && d.backInterest.value > 0) {
      flags.push(`BACK-INTEREST ${name} +${formatMoney(d.backInterest.value)}`);
    }
    if (d.negativeAmortization) {
      flags.push(`NEG-AMORT ${name}`);
    }
  }
  return flags.join("; ");
}

function renderLedger(input: SimInput, run: PlanRun, showAll: boolean): string[] {
  const out: string[] = ["", "== Monthly ledger =="];
  if (run.months.length === 0) {
    out.push("(no simulated months)");
    return out;
  }

  const debtNames = new Map<string, string>(input.debts.map((d) => [d.id, d.name]));
  const visible = showAll ? run.months : run.months.slice(0, DEFAULT_MAX_LEDGER_ROWS);
  const hiddenCount = run.months.length - visible.length;

  // Format per-debt cells with internally aligned Pay / Int / Close sub-columns.
  const debtTriples = input.debts.map((debt) => {
    const triples = visible.map((m) => {
      const dm: DebtMonth | undefined = m.debts.find((x) => x.debtId === debt.id);
      return {
        pay: formatMoney(dm?.paymentCents ?? 0),
        int: formatMoney(dm?.interest.value ?? 0),
        close: formatMoney(dm?.closingCents ?? 0),
      };
    });
    const payW = Math.max(3, ...triples.map((t) => t.pay.length));
    const intW = Math.max(3, ...triples.map((t) => t.int.length));
    const closeW = Math.max(5, ...triples.map((t) => t.close.length));
    return triples.map((t) => `${t.pay.padStart(payW)} / ${t.int.padStart(intW)} / ${t.close.padStart(closeW)}`);
  });

  const hasAnyFlags = visible.some((r) => rowFlags(r, debtNames).length > 0);
  const headers = [
    "Month",
    ...input.debts.map((d) => `${d.name} (Pay / Int / Close)`),
    "EF Dep",
    "Sav Dep",
    "Sav Bal",
    ...(hasAnyFlags ? ["Flags"] : []),
  ];
  const aligns: Align[] = [
    "left",
    ...input.debts.map((): Align => "right"),
    "right",
    "right",
    "right",
    ...(hasAnyFlags ? (["left"] as const) : []),
  ];

  const rows = visible.map((m, rowIdx) => {
    const base = [
      m.month,
      ...input.debts.map((_, dIdx) => debtTriples[dIdx]?.[rowIdx] ?? ""),
      formatMoney(m.efDepositCents),
      formatMoney(m.savingsDepositCents),
      formatMoney(m.savingsBalanceCents),
    ];
    if (hasAnyFlags) base.push(rowFlags(m, debtNames));
    return base;
  });

  out.push(...renderTable(headers, aligns, rows));
  if (hiddenCount > 0) {
    out.push(`… ${hiddenCount} more ${hiddenCount === 1 ? "month" : "months"} …`);
  }

  const t = run.totals;
  out.push(
    `Totals (${run.months.length} mo): paid ${formatMoney(t.totalPaid.value)} | interest ${formatMoney(t.totalInterest.value)} | back interest ${formatMoney(t.totalBackInterest.value)} | EF deposits ${formatMoney(t.totalEfDeposits.value)} | savings end ${formatMoney(t.endingSavings.value)}`,
  );
  return out;
}

function renderStrategyComparison(input: SimInput, plan: Plan): { lines: string[]; planRun: PlanRun } {
  const pp = planPayoff(input, plan);
  const cashflowSummary: StrategySummary =
    pp.result.strategy === "cashflow"
      ? summarize(pp.result)
      : summarize(runStrategy(input, { ...plan, strategy: "cashflow" }));

  const summaries: readonly StrategySummary[] = [pp.compare.avalanche, pp.compare.snowball, cashflowSummary];
  const headers = ["Strategy", "Total Interest (incl. back)", "Payoff Month", "Capped", "Promo Guard"];
  const aligns: Align[] = ["left", "right", "left", "left", "left"];
  const rows = summaries.map((s) => [
    strategyLabel(s.strategy),
    formatMoney(s.interest.value),
    s.payoffMonth ?? "never",
    s.capped ? "yes" : "no",
    s.promoGuardAdopted ? "override adopted" : "base order",
  ]);

  const pg = pp.result.promoGuard;
  const pgVal = pg.value;
  const guardSummary = pgVal.adopted
    ? `adopted (${pgVal.targets.map((t) => `${t.debtId} until ${t.untilMonth}`).join(", ")}; interest ${formatMoney(pgVal.chosenInterestCents)} vs unguarded ${formatMoney(pgVal.baseInterestCents)})`
    : `not adopted (interest ${formatMoney(pgVal.chosenInterestCents)})`;
  const guardFormula = isDerived(pg) ? pg.math.formula : "";

  const lines = [
    "",
    "== Strategy comparison ==",
    ...renderTable(headers, aligns, rows),
    `Snowball vs avalanche delta (interestDeltaCents): ${formatMoney(pp.compare.interestDeltaCents.value)}`,
    `Promo-cliff guard: ${guardSummary}`,
    `  formula: ${guardFormula}`,
  ];
  return { lines, planRun: pp.result };
}

function renderGoals(fixture: DemoFixture): string[] {
  const { input, plan, goals } = fixture;
  const li = leastInterest(input, plan);
  const fc = freeCashSoonest(input, plan);

  let payoffLine = "payoffBy:         not configured in fixture";
  if (goals?.payoffBy !== undefined) {
    const ans = payoffByDate(input, plan, goals.payoffBy);
    payoffLine = ans.found
      ? `payoffBy (${goals.payoffBy}): ${formatMoney(ans.budgetCents.value)}/mo required (payoff ${ans.result.payoffMonth ?? "never"})`
      : `payoffBy (${goals.payoffBy}): not reachable — ${ans.reason}`;
  }

  let saveLine = "saveBy:           not configured in fixture";
  if (goals?.saveBy !== undefined) {
    const { targetCents, month } = goals.saveBy;
    const ans = saveByDate(input, plan, targetCents, month);
    saveLine = ans.found
      ? `saveBy (${formatMoney(targetCents)} by ${month}): ${formatMoney(ans.budgetCents.value)}/mo required (implied deposit ${formatMoney(ans.impliedMonthlyDepositCents.value)}/mo)`
      : `saveBy (${formatMoney(targetCents)} by ${month}): not reachable — ${ans.reason}`;
  }

  const fcDetail =
    fc.month.value === null
      ? `${fc.strategy.value} (no debt paid off within simulation)`
      : `${fc.strategy.value} — ${fc.month.value}, frees ${formatMoney(fc.freedCents.value)}/mo`;

  return [
    "",
    "== Goal answers ==",
    `leastInterest:    ${li.strategy.value} (${formatMoney(li.interest.value)} total interest, payoff ${li.result.payoffMonth ?? "never"})`,
    `freeCashSoonest:  ${fcDetail}`,
    payoffLine,
    saveLine,
  ];
}

function renderAsks(asks: readonly Ask[]): string[] {
  const out = ["", "== Questions worth answering =="];
  if (asks.length === 0) {
    out.push("Nothing assumed changes the answer (within $25.00 interest and 1 month payoff tolerance).");
    return out;
  }
  asks.forEach((ask, idx) => {
    out.push(
      `#${idx + 1}  ${ask.label} [${ask.id}] — impact ${formatMoney(ask.impactCents.value)} (reasons: ${ask.reasons.join(", ")})`,
    );
    out.push(`    ${ask.question}`);
    out.push(
      `    low -> ${ask.atLo.strategy}, payoff ${ask.atLo.payoffMonth ?? "never"}, interest ${formatMoney(ask.atLo.totalInterest.value)} | high -> ${ask.atHi.strategy}, payoff ${ask.atHi.payoffMonth ?? "never"}, interest ${formatMoney(ask.atHi.totalInterest.value)}`,
    );
  });
  return out;
}

// ---------------------------------------------------------------------------
// Show-the-math tree (--math)
// ---------------------------------------------------------------------------

function formatNodeValue(node: Resolved<unknown>): string {
  const v = node.value;
  if (typeof v === "number") {
    const label = node.label ?? "";
    if (/^Days in cycle\b/.test(label)) return `${v} days`;
    if (/\bAPR\b|card rate|Savings rate|transfer fee %/i.test(label)) return formatBps(v);
    return formatMoney(v);
  }
  if (typeof v === "string") return v;
  return JSON.stringify(v);
}

function formatRefs(refs: readonly SourceRef[] | undefined): string {
  if (!refs || refs.length === 0) return "";
  const shown = refs.slice(0, 2).map((r) => `${r.kind}:${r.id}`);
  const extra = refs.length > 2 ? `, +${refs.length - 2} more` : "";
  return ` (from ${shown.join(", ")}${extra})`;
}

function renderMathNode(
  node: Resolved<unknown>,
  indent: string,
  childIndent: string,
  depth: number,
  maxDepth: number,
): string[] {
  const label = node.label ?? "value";
  const rangeStr =
    node.range !== undefined && typeof node.range.lo === "number" && typeof node.range.hi === "number"
      ? ` (range ${formatNodeValue({ ...node, value: node.range.lo })}..${formatNodeValue({ ...node, value: node.range.hi })})`
      : "";
  const refStr = node.source !== "derived" ? formatRefs(node.from) : "";
  const head = `${indent}${label}: ${formatNodeValue(node)} [${node.source}]${rangeStr}${refStr}`;

  if (!isDerived(node)) return [head];
  if (depth >= maxDepth) {
    return [`${head} — = ${node.math.formula} (${node.math.inputs.length} inputs; depth limit)`];
  }

  const lines = [head, `${childIndent}  = ${node.math.formula}`];
  const inputs = node.math.inputs;
  const shown = inputs.slice(0, DEFAULT_MATH_MAX_INPUTS);
  const hidden = inputs.length - shown.length;

  shown.forEach((inp, idx) => {
    const isLast = idx === shown.length - 1 && hidden === 0;
    const branch = `${childIndent}  ${isLast ? "└─ " : "├─ "}`;
    const nextIndent = `${childIndent}  ${isLast ? "   " : "│  "}`;
    lines.push(...renderMathNode(inp, branch, nextIndent, depth + 1, maxDepth));
  });
  if (hidden > 0) {
    lines.push(`${childIndent}  └─ … ${hidden} more ${hidden === 1 ? "input" : "inputs"} …`);
  }
  return lines;
}

function renderMathSection(run: PlanRun, maxDepth: number): string[] {
  const root = interestWithBack(run, `Total interest incl. back interest (${strategyLabel(run.strategy)})`);
  return ["", "== Show the math: Total interest ==", ...renderMathNode(root, "", "", 0, maxDepth)];
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export function renderReport(rawFixture: DemoFixture, opts: ReportOptions = {}): string {
  const fixture = validateFixture(rawFixture);
  const maxDepth = opts.mathMaxDepth ?? DEFAULT_MATH_MAX_DEPTH;
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 0) {
    throw new RangeError(`mathMaxDepth must be an integer >= 0 (got ${maxDepth})`);
  }

  const { lines: strategyLines, planRun } = renderStrategyComparison(fixture.input, fixture.plan);
  const asks = findAsks(fixture.input, fixture.plan);

  const lines: string[] = [
    ...renderHeader(fixture, planRun),
    ...renderLedger(fixture.input, planRun, opts.all === true),
    ...strategyLines,
    ...renderGoals(fixture),
    ...renderAsks(asks),
    ...(opts.math === true ? renderMathSection(planRun, maxDepth) : []),
  ];
  return lines.join("\n");
}
