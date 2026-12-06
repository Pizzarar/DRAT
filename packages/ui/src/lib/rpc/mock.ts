// Deterministic in-memory mock of the RPC contract (UX-RPC-SWAP replaces it).
import {
  CATEGORY_LABELS,
  EXTRA_HISTORY,
  MONTHS,
  THIS_MONTH,
  TODAY,
  accounts as seedAccounts,
  cards as seedCards,
  goals as seedGoals,
  loan as seedLoan,
  transactions as seedTxns,
} from '../fixtures/data';
import type { RpcClient } from './client';
import {
  addDays,
  addMonths,
  daysBetween,
  derived,
  makeRef,
  median3,
  monthsBetween,
  override,
  r,
  refKey,
  refRegistry,
  sumOf,
} from './resolved';
import type {
  Account,
  Card,
  CategorySpend,
  DebtPlan,
  DebtPlanRequest,
  DebtSchedule,
  GoalPatch,
  GoalsSummary,
  HomeSummary,
  IsoDate,
  MerchantSpend,
  Money,
  OverspendFlag,
  QueueCard,
  RecurringCharge,
  RecurringSeries,
  Resolved,
  SavingsGoal,
  ScheduleRow,
  SourceRef,
  SpendingSummary,
  SubscriptionReview,
  Transaction,
} from './types';

const DEFAULT_EXTRA = 30_000;
const DUE: Record<string, IsoDate> = { summit: '2026-12-18', hearth: '2026-12-24', ridge: '2026-12-20', car: '2026-12-28' };
const todayRef = () => r(TODAY, 'user', 'Today (fixed demo date)');

interface Debt {
  id: string;
  name: string;
  balance: Money;
  apr: Resolved<number>;
  min: Money;
  promo?: { endsOn: Resolved<string>; accrued: Money };
}

type GoalSeed = ReturnType<typeof seedGoals>[number];

export function createMockRpc(): RpcClient {
  let accounts: Account[] = seedAccounts();
  let cards = seedCards();
  const loan = seedLoan();
  let txns: Transaction[] = seedTxns();
  let goalSeeds: GoalSeed[] = seedGoals();
  const rules = new Map<string, string>();
  const caps = new Map<string, Resolved<number>>();
  let vault: { passphrase: string } | null = null;
  let importCount = 0;
  const overrideLog = new Map<string, Resolved<string | null>>(); // txnId/cardId -> override
  const cardOverrides = new Map<string, Resolved<string>>();
  let queue: QueueCard[] = [
    {
      id: 'q-atlas',
      kind: 'still-using-card',
      title: 'Still using Old Atlas Card?',
      body: 'Last used 2026-04-02. If not, you could consider closing it.',
      debtId: 'atlas',
      figure: cards.find((c) => c.id === 'atlas')!.creditLimit,
    },
    {
      id: 'q-hearth',
      kind: 'promo-ending',
      title: 'Hearth promo ends 2027-03-06',
      body: 'Any balance left then is charged the deferred interest.',
      debtId: 'hearth',
      figure: cards.find((c) => c.id === 'hearth')!.promo!.deferredInterestAccrued,
    },
    {
      id: 'q-extra',
      kind: 'confirm-assumption',
      title: 'Is $300 a month extra right?',
      body: 'We assumed this amount for your payoff plan.',
      figure: extraBudgetDefault(),
    },
  ];

  function extraBudgetDefault(): Money {
    return r(DEFAULT_EXTRA, 'assumed', 'Assumed extra monthly payment', {
      range: { lo: 20_000, hi: 40_000 },
    });
  }

  // ---------- spending ----------
  const isSpend = (t: Transaction) => !t.isTransfer && t.categoryId !== 'income' && !(t.amountCents > 0 && t.categoryId === null);
  const inMonth = (t: Transaction, m: string) => t.date.startsWith(m);
  const txnInput = (t: Transaction): Money =>
    r(-t.amountCents, 'statement', `${t.merchant} ${t.date}`, { ref: { kind: 'txn', id: t.id } });

  function catTotal(m: string, cat: string | null): Money {
    const list = txns.filter((t) => isSpend(t) && inMonth(t, m) && t.categoryId === cat);
    return sumOf(`${cat ? CATEGORY_LABELS[cat] ?? cat : 'Uncategorized'} ${m}`, list.map(txnInput), 'sum of charges − refunds');
  }
  const monthCats = (m: string) => [
    ...new Set(txns.filter((t) => isSpend(t) && inMonth(t, m) && t.categoryId !== null).map((t) => t.categoryId as string)),
  ];

  function overspend(): OverspendFlag[] {
    const priors = MONTHS.slice(0, 3);
    const flags: OverspendFlag[] = [];
    for (const cat of monthCats(THIS_MONTH)) {
      const thisMonth = catTotal(THIS_MONTH, cat);
      const priorM = priors.map((m) => catTotal(m, cat));
      const medianV = median3(priorM[0].value, priorM[1].value, priorM[2].value);
      const median = derived(medianV, `Median ${CATEGORY_LABELS[cat] ?? cat}`, 'median of the 3 prior months', priorM);
      const cap = caps.get(cat);
      const ruleHit = thisMonth.value > 1.25 * medianV && thisMonth.value - medianV >= 2500;
      const capHit = cap !== undefined && thisMonth.value > cap.value;
      if (!ruleHit && !capHit) continue;
      flags.push({
        categoryId: cat,
        label: CATEGORY_LABELS[cat] ?? cat,
        thisMonth,
        median,
        priorMonths: priorM,
        cap,
        overBy: derived(
          thisMonth.value - medianV,
          `Over usual ${CATEGORY_LABELS[cat] ?? cat}`,
          'this month − median of prior 3 months (flag if > 1.25× median and ≥ $25 over, or over cap)',
          [thisMonth, median, ...priorM, ...(cap ? [cap] : [])],
        ),
      });
    }
    return flags;
  }

  function series(): RecurringSeries[] {
    const byMerchant = new Map<string, { date: string; amountCents: number }[]>();
    for (const t of txns.filter((t) => t.categoryId === 'subscriptions' && t.amountCents < 0)) {
      const a = byMerchant.get(t.merchant) ?? [...(EXTRA_HISTORY[t.merchant] ?? [])];
      a.push({ date: t.date, amountCents: -t.amountCents });
      byMerchant.set(t.merchant, a);
    }
    return [...byMerchant].map(([merchant, charges]) => {
      charges.sort((a, b) => (a.date < b.date ? -1 : 1));
      const gap = charges.length > 1 ? daysBetween(charges[charges.length - 2].date, charges[charges.length - 1].date) : 30;
      return { merchant, cadence: gap > 300 ? 'yearly' : 'monthly', charges };
    });
  }

  function reviews(): { reviews: SubscriptionReview[]; recurring: RecurringCharge[] } {
    const out: SubscriptionReview[] = [];
    const rec: RecurringCharge[] = [];
    for (const s of series()) {
      const last = s.charges[s.charges.length - 1];
      const prev = s.charges[s.charges.length - 2];
      const mk = (c: { date: string; amountCents: number }, i: number) =>
        r(c.amountCents, 'statement', `${s.merchant} charge ${c.date}`, { ref: makeRef('statement', `${s.merchant} ${c.date}`) });
      const latest = mk(last, 0);
      const previous = prev ? mk(prev, 1) : undefined;
      const lastDate = r(last.date, 'statement', `${s.merchant} last charge`, { ref: makeRef('statement', `${s.merchant} ${last.date}`) });
      const periods = s.cadence === 'yearly' ? 1 : s.cadence === 'monthly' ? 12 : 52;
      const step = s.cadence === 'yearly' ? 12 : 1;
      const grace = s.cadence === 'yearly' ? 15 : 5;
      const next = addMonths(last.date, step);
      const flags: SubscriptionReview['flags'] = [];
      let priceIncreasePct: Resolved<number> | undefined;
      if (previous && last.amountCents > previous.value * 1.05 && last.amountCents - previous.value >= 100) {
        flags.push('price-hike');
        priceIncreasePct = derived(
          Math.round(((last.amountCents - previous.value) / previous.value) * 1000) / 10,
          `${s.merchant} price increase %`,
          '(latest − previous) ÷ previous × 100',
          [latest, previous],
        );
      }
      const dueBy = derived(addDays(next, grace), `${s.merchant} charge due by`, `last charge + 1 ${s.cadence === 'yearly' ? 'year' : 'month'} + ${grace} day grace`, [lastDate]);
      let overdueSince: Resolved<string> | undefined;
      if (TODAY > dueBy.value) {
        flags.push('missed-charge');
        overdueSince = dueBy;
      }
      const annualCost = derived(last.amountCents * periods, `${s.merchant} annual cost`, `latest charge × ${periods} per year`, [latest]);
      out.push({ merchant: s.merchant, cadence: s.cadence, flags, latest, previous, priceIncreasePct, lastChargeOn: lastDate, overdueSince, annualCost });
      rec.push({
        merchant: s.merchant,
        cadence: s.cadence,
        latest,
        nextExpectedOn: derived(next, `${s.merchant} next charge`, `last charge + 1 ${s.cadence === 'yearly' ? 'year' : 'month'}`, [lastDate]),
        annualCost,
      });
    }
    return { reviews: out, recurring: rec };
  }

  function spending(): SpendingSummary {
    const catIds = monthCats(THIS_MONTH);
    const cats: CategorySpend[] = catIds
      .map((c) => ({ categoryId: c, label: CATEGORY_LABELS[c] ?? c, total: catTotal(THIS_MONTH, c) }))
      .sort((a, b) => b.total.value - a.total.value);
    const uncategorized: CategorySpend = { categoryId: null, label: 'Uncategorized', total: catTotal(THIS_MONTH, null) };
    const total = sumOf(`All spending ${THIS_MONTH}`, [...cats.map((c) => c.total), uncategorized.total], 'sum of category totals');
    const monthlySeries = MONTHS.map((m) => ({
      month: m,
      total: sumOf(`Spending ${m}`, [...monthCats(m).map((c) => catTotal(m, c)), catTotal(m, null)], 'sum of category totals'),
    }));
    const byMerchant = new Map<string, Transaction[]>();
    for (const t of txns.filter((t) => isSpend(t) && MONTHS.includes(t.date.slice(0, 7)))) {
      byMerchant.set(t.merchant, [...(byMerchant.get(t.merchant) ?? []), t]);
    }
    const topMerchants: MerchantSpend[] = [...byMerchant]
      .map(([merchant, list]) => ({
        merchant,
        count: list.length,
        total: sumOf(`${merchant} ${MONTHS[0]}..${MONTHS[MONTHS.length - 1]}`, list.map(txnInput), 'sum of charges − refunds'),
      }))
      .sort((a, b) => b.total.value - a.total.value || a.merchant.localeCompare(b.merchant))
      .slice(0, 5);
    const rv = reviews();
    return {
      month: THIS_MONTH,
      spendByCategory: { month: THIS_MONTH, categories: cats, uncategorized, total },
      monthlySeries,
      topMerchants,
      overspendFlags: overspend(),
      reviewSubscriptions: rv.reviews,
      recurring: rv.recurring,
    };
  }

  // ---------- debts ----------
  function debts(): Debt[] {
    const out: Debt[] = cards
      .filter((c) => c.balance.value > 0)
      .map((c) => ({
        id: c.id,
        name: c.name,
        balance: c.balance,
        apr: c.apr,
        min: c.minPayment,
        promo: c.promo && { endsOn: c.promo.endsOn, accrued: c.promo.deferredInterestAccrued },
      }));
    out.push({ id: loan.id, name: loan.name, balance: loan.balance, apr: loan.apr, min: loan.minPayment });
    return out;
  }

  function plan(req: DebtPlanRequest): DebtPlan {
    const ds = debts();
    const extraDefault = extraBudgetDefault();
    const extraInput =
      req.extraPaymentCents !== undefined ? r(req.extraPaymentCents, 'user', 'Extra payment (what-if)') : undefined;
    const extraBudget = extraInput
      ? derived(extraDefault.value + extraInput.value, 'Extra monthly budget', 'assumed extra + what-if extra', [extraDefault, extraInput])
      : extraDefault;
    const first = req.payFirstDebtId ? ds.find((d) => d.id === req.payFirstDebtId) : undefined;
    const firstOverride = first ? override(first.id, `Pay ${first.name} first`, `payfirst-${first.id}`) : undefined;
    // Priority order.
    const cmp =
      req.goal === 'least-interest'
        ? (a: Debt, b: Debt) => (b.promo ? 1 : 0) - (a.promo ? 1 : 0) || b.apr.value - a.apr.value
        : (a: Debt, b: Debt) => a.balance.value / (a.min.value || 1) - b.balance.value / (b.min.value || 1);
    const order = [...ds].sort(cmp);
    if (first) order.splice(0, 0, ...order.splice(order.indexOf(first), 1));
    const bal = new Map(ds.map((d) => [d.id, d.balance] as [string, Resolved<number>]));
    const rows = new Map<string, ScheduleRow[]>(ds.map((d) => [d.id, []]));
    const budget = ds.reduce((a, d) => a + d.min.value, 0) + extraBudget.value;
    const cliffApplied = new Set<string>();
    const balAtEnd = new Map<string, Resolved<number>>();
    for (let k = 0; k < 360 && [...bal.values()].some((b) => b.value > 0); k++) {
      const date = addMonths(TODAY, k);
      const pay = new Map<string, number>();
      const intr = new Map<string, Resolved<number>>();
      const afterInt = new Map<string, number>();
      for (const d of ds) {
        const prev = bal.get(d.id)!;
        if (prev.value <= 0) continue;
        let interest: Resolved<number>;
        const regular = Math.round((prev.value * d.apr.value) / 120_000);
        if (d.promo && date <= d.promo.endsOn.value) {
          interest = derived(0, `${d.name} interest`, 'deferred-interest promo: no interest charged until promo ends', [d.promo.endsOn]);
        } else if (d.promo && !cliffApplied.has(d.id)) {
          cliffApplied.add(d.id);
          interest = derived(regular + d.promo.accrued.value, `${d.name} interest`, 'balance × APR ÷ 12 + deferred interest accrued (promo ended with balance owed)', [prev, d.apr, d.promo.accrued]);
        } else {
          interest = derived(regular, `${d.name} interest`, 'balance × APR ÷ 12', [prev, d.apr]);
        }
        intr.set(d.id, interest);
        afterInt.set(d.id, prev.value + interest.value);
        pay.set(d.id, Math.min(afterInt.get(d.id)!, d.min.value));
      }
      let left = budget - [...pay.values()].reduce((a, x) => a + x, 0);
      for (const d of order) {
        if (!afterInt.has(d.id) || left <= 0) continue;
        const room = afterInt.get(d.id)! - pay.get(d.id)!;
        const add = Math.min(room, left);
        pay.set(d.id, pay.get(d.id)! + add);
        left -= add;
      }
      for (const d of ds) {
        if (!afterInt.has(d.id)) continue;
        const prev = bal.get(d.id)!;
        const interest = intr.get(d.id)!;
        const paymentV = pay.get(d.id)!;
        const payment = derived(
          paymentV,
          `${d.name} payment ${date}`,
          'minimum + share of (monthly budget − all minimums), capped at balance owed',
          [d.min, extraBudget, ...(firstOverride ? [firstOverride] : [])],
        );
        const balance = derived(afterInt.get(d.id)! - paymentV, `${d.name} balance after ${date}`, 'previous balance + interest − payment', [prev, interest, payment]);
        rows.get(d.id)!.push({ month: date, payment, interest, balance });
        bal.set(d.id, balance);
        if (d.promo && date <= d.promo.endsOn.value) balAtEnd.set(d.id, balance);
      }
    }
    const start = todayRef();
    const schedules: DebtSchedule[] = ds.map((d) => {
      const rs = rows.get(d.id)!;
      const n = derived(rs.length, `${d.name} payments to payoff`, 'count of monthly payments until balance reaches 0', [rs[rs.length - 1].balance]);
      return {
        debtId: d.id,
        name: d.name,
        order: order.indexOf(d) + 1,
        rows: rs,
        totalInterest: sumOf(`${d.name} total interest`, rs.map((x) => x.interest), 'sum of monthly interest'),
        payoffDate: derived(rs[rs.length - 1].month, `${d.name} payoff date`, 'first payment date + (payments − 1) months', [start, n]),
      };
    });
    const last = [...schedules].sort((a, b) => (a.payoffDate.value < b.payoffDate.value ? 1 : -1))[0];
    const promoDebt = ds.find((d) => d.promo);
    let promoCliff: DebtPlan['promoCliff'];
    if (promoDebt?.promo) {
      const b = balAtEnd.get(promoDebt.id) ?? promoDebt.balance;
      promoCliff = {
        debtId: promoDebt.id,
        endsOn: promoDebt.promo.endsOn,
        balanceAtEnd: derived(b.value, `${promoDebt.name} balance at promo end`, 'balance after the last payment on or before promo end date', [b, promoDebt.promo.endsOn]),
        deferredInterest: promoDebt.promo.accrued,
        hit: b.value > 0,
      };
    }
    return {
      goal: req.goal,
      extraBudget,
      debts: schedules,
      totalInterest: sumOf('Total interest', schedules.map((s) => s.totalInterest), 'sum of interest across debts'),
      payoffDate: derived(last.payoffDate.value, 'Debt-free date', 'latest payoff date across debts', schedules.map((s) => s.payoffDate)),
      promoCliff,
      payFirstDebtId: first?.id,
    };
  }

  // ---------- goals ----------
  function goalsSummary(): GoalsSummary {
    const goals: SavingsGoal[] = goalSeeds.map((g) => {
      const monthsLeft = derived(
        Math.max(1, monthsBetween(TODAY, g.targetDate.value)),
        `${g.name} months left`,
        'months from today to target date (min 1)',
        [todayRef(), g.targetDate],
      );
      const remaining = Math.max(0, g.target.value - g.saved.value);
      const monthlyNeeded = derived(Math.ceil(remaining / monthsLeft.value), `${g.name} needed per month`, '(target − saved) ÷ months left, rounded up', [g.target, g.saved, monthsLeft]);
      const monthsTo = (c: number) => (remaining === 0 ? 0 : c <= 0 ? 600 : Math.ceil(remaining / c));
      const c = g.monthlyContribution;
      const range = c.range
        ? { lo: addMonths(TODAY, monthsTo(c.range.hi)), hi: addMonths(TODAY, monthsTo(c.range.lo)) }
        : undefined;
      const projectedDate = derived(addMonths(TODAY, monthsTo(c.value)), `${g.name} projected finish`, 'today + ceil((target − saved) ÷ monthly contribution) months', [g.target, g.saved, c], range);
      return { ...g, monthlyNeeded, projectedDate };
    });
    return { goals, totalSaved: sumOf('Total saved', goals.map((g) => g.saved), 'sum of goal balances') };
  }

  // ---------- home ----------
  function home(): HomeSummary {
    const p = plan({ goal: 'least-interest' });
    const payHere = p.debts.map((d) => {
      const row = d.rows[0];
      const reason = d.order === 1 ? (d.debtId === p.promoCliff?.debtId ? 'promo-payoff' : 'extra-target') : 'minimum';
      return {
        id: `pay-${d.debtId}`,
        debtId: d.debtId,
        label: d.name,
        amount: row.payment,
        dueOn: r(DUE[d.debtId] ?? TODAY, 'statement', `${d.name} due date`),
        reason: reason as 'minimum' | 'extra-target' | 'promo-payoff',
      };
    });
    return {
      month: TODAY.slice(0, 7),
      cashOnHand: accounts[0].balance,
      payHere,
      totalToPay: sumOf('Total to pay this month', payHere.map((x) => x.amount), 'sum of payments'),
      queue: queue.map((q) => ({ ...q })),
    };
  }

  // ---------- describe ----------
  function describeRef(ref: SourceRef): string {
    switch (ref.kind) {
      case 'txn': {
        const t = txns.find((x) => x.id === ref.id);
        return t ? `${t.merchant}, ${t.date}, txn ${t.id}` : 'txn (missing)';
      }
      case 'balance':
      case 'account': {
        const a = accounts.find((x) => x.id === ref.id);
        return a ? `${a.name} ••${ref.id === 'chk' ? '4417' : '9082'} ${ref.kind === 'balance' ? 'balance, Nov 2026 statement' : 'account'}` : `${ref.kind} (missing)`;
      }
      default:
        return refRegistry.get(refKey(ref)) ?? `${ref.kind} (missing)`;
    }
  }

  const rpc: RpcClient = {
    sources: {
      async describe({ refs }) {
        const out: Record<string, string> = {};
        for (const ref of refs) out[refKey(ref)] = describeRef(ref);
        return out;
      },
    },
    async createVault(passphrase) {
      if (passphrase.length < 8) throw new Error('passphrase too short');
      vault = { passphrase };
      let h = 7;
      for (const ch of passphrase) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      const w = ['MAPLE', 'RIVER', 'LANTERN', 'HARBOR', 'EMBER', 'QUILL'];
      return { recoveryKey: [0, 1, 2, 3].map((i) => `${w[Math.floor(h / 7 ** i) % w.length]}-${(Math.floor(h / 11 ** i) % 90) + 10}`).join('-') };
    },
    async unlock(passphrase) {
      return { ok: vault !== null && vault.passphrase === passphrase };
    },
    async importStatements(files) {
      importCount++;
      const names = files.map((f) => f.name);
      const transactions = names.reduce((a, n) => a + 20 + (n.length % 7) * 3, 0);
      const card: QueueCard = {
        id: `q-import-${importCount}`,
        kind: 'import-review',
        title: `Review ${transactions} imported transactions`,
        body: `From ${names.join(', ') || 'no files'}. Check categories look right.`,
      };
      if (names.length > 0) queue = [...queue, card];
      return { files: names.length, accounts: names.length, transactions, newQueueCards: names.length > 0 ? [card] : [] };
    },
    async getHome() {
      return home();
    },
    async getSpending() {
      return spending();
    },
    async getDebtPlan(req) {
      return plan(req);
    },
    async getGoals() {
      return goalsSummary();
    },
    async getAccounts() {
      return accounts;
    },
    async getCards() {
      return cards.map((c) => ({ ...c, usage: cardOverrides.get(c.id) as Card['usage'] }));
    },
    async getTransactions(month) {
      return txns.filter((t) => !month || inMonth(t, month)).map((t) => ({ ...t, category: overrideLog.get(t.id) }));
    },
    async resolveQueueCard(cardId, action) {
      const q = queue.find((x) => x.id === cardId);
      if (!q) throw new Error(`unknown queue card ${cardId}`);
      if (q.kind === 'still-using-card' && q.debtId && action !== 'dismiss') {
        const using = action === 'still-using';
        cards = cards.map((c) => (c.id === q.debtId ? { ...c, maybeUnused: false, status: using ? 'active' : 'unused' } : c));
        cardOverrides.set(q.debtId, override(using ? 'active' : 'unused', `You said: ${using ? 'still using' : 'not using'} ${q.debtId}`, `card-${q.debtId}`));
      }
      queue = queue.filter((x) => x.id !== cardId);
    },
    async setTxnCategory(txnId, categoryId) {
      const t = txns.find((x) => x.id === txnId);
      if (!t) throw new Error(`unknown txn ${txnId}`);
      overrideLog.set(txnId, override(categoryId, `Category for ${t.merchant} ${t.date}`, `cat-${txnId}`));
      txns = txns.map((x) => (x.id === txnId ? { ...x, categoryId } : x));
    },
    async setCategoryRule({ merchant, categoryId }) {
      rules.set(merchant, categoryId);
      for (const t of txns) {
        if (t.merchant === merchant && !t.isTransfer) {
          overrideLog.set(t.id, override(categoryId, `Rule: ${merchant} → ${categoryId}`, `rule-${merchant}`));
        }
      }
      txns = txns.map((x) => (x.merchant === merchant && !x.isTransfer ? { ...x, categoryId } : x));
    },
    async updateGoal(goalId, patch: GoalPatch) {
      const g = goalSeeds.find((x) => x.id === goalId);
      if (!g) throw new Error(`unknown goal ${goalId}`);
      goalSeeds = goalSeeds.map((x) =>
        x.id !== goalId
          ? x
          : {
              ...x,
              target: patch.targetCents !== undefined ? r(patch.targetCents, 'user', `${x.name} target`) : x.target,
              targetDate: patch.targetDate !== undefined ? r(patch.targetDate, 'user', `${x.name} target date`) : x.targetDate,
              monthlyContribution:
                patch.monthlyCents !== undefined ? r(patch.monthlyCents, 'user', `${x.name} monthly contribution`) : x.monthlyContribution,
            },
      );
      return goalsSummary();
    },
  };
  void caps;
  return rpc;
}
