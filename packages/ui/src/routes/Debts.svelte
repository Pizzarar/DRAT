<script lang="ts">
  import type { Resolved } from '@clearpath/contract';
  import { onMount } from 'svelte';
  import DebtScheduleCard from '../lib/components/debts/DebtScheduleCard.svelte';
  import FixAssumptionSheet from '../lib/components/debts/FixAssumptionSheet.svelte';
  import PromoCliffBanner from '../lib/components/debts/PromoCliffBanner.svelte';
  import {
    resolveAssumptionTarget,
    type AssumptionEditSpec,
  } from '../lib/components/debts/assumptionTarget';
  import Num from '../lib/components/Num.svelte';
  import { rpc, type RpcClient } from '../lib/rpc/client';
  import type {
    Card,
    DebtGoal,
    DebtPlan,
    DebtPlanRequest,
  } from '../lib/rpc/types';

  interface Props {
    rpcClient?: RpcClient;
  }

  let { rpcClient = rpc }: Props = $props();

  const uid = Math.random().toString(36).slice(2, 8);
  const extraInputId = `extra-monthly-${uid}`;
  const extraHelperId = `extra-helper-${uid}`;
  const extraErrorId = `extra-error-${uid}`;
  const payFirstId = `pay-first-${uid}`;

  let goal = $state<DebtGoal>('least-interest');
  let extraDraft = $state('');
  let extraPaymentCents = $state<number | undefined>(undefined);
  let extraInputError = $state<string | null>(null);
  let payFirstDebtId = $state<string>('');

  let plan = $state<DebtPlan | null>(null);
  let cards = $state<Card[]>([]);
  let debtOptions = $state<Array<{ debtId: string; name: string }>>([]);
  let loading = $state(true);
  let errorMsg = $state<string | null>(null);
  let statusNotice = $state<string | null>(null);

  let activeFix = $state<{
    spec: AssumptionEditSpec;
    returnFocusEl: HTMLElement | null;
    fallbackFocusEl: HTMLElement | null;
  } | null>(null);

  let pageHeadingEl = $state<HTMLHeadingElement | null>(null);

  let reqCounter = 0;

  function buildRequest(): DebtPlanRequest {
    return {
      goal,
      ...(extraPaymentCents !== undefined ? { extraPaymentCents } : {}),
      ...(payFirstDebtId !== '' ? { payFirstDebtId } : {}),
    };
  }

  async function fetchPlan(preserveContent = false) {
    const seq = ++reqCounter;
    if (!preserveContent) {
      loading = true;
    }
    errorMsg = null;
    try {
      const [nextPlan, nextCards] = await Promise.all([
        rpcClient.getDebtPlan(buildRequest()),
        rpcClient.getCards(),
      ]);
      if (seq !== reqCounter) return;
      plan = nextPlan;
      cards = nextCards;
      if (debtOptions.length === 0) {
        debtOptions = nextPlan.debts.map((d) => ({
          debtId: d.debtId,
          name: d.name,
        }));
      }
    } catch (err) {
      if (seq !== reqCounter) return;
      errorMsg = err instanceof Error ? err.message : 'Could not compute debt payoff plan.';
    } finally {
      if (seq === reqCounter) {
        loading = false;
      }
    }
  }

  onMount(() => {
    void fetchPlan();
  });

  function handleGoalChange(nextGoal: DebtGoal) {
    if (goal === nextGoal) return;
    goal = nextGoal;
    statusNotice =
      nextGoal === 'least-interest'
        ? 'Updated plan for goal: Least interest.'
        : 'Updated plan for goal: Free up monthly cash soonest.';
    void fetchPlan(true);
  }

  function parseExtraDraft(raw: string): { ok: true; cents: number | undefined } | { ok: false; error: string } {
    const trimmed = raw.trim();
    if (trimmed === '') {
      return { ok: true, cents: undefined };
    }
    const dollars = Number(trimmed);
    if (!Number.isFinite(dollars) || dollars < 0) {
      return { ok: false, error: 'Enter a non-negative dollar amount, such as 150.' };
    }
    if (dollars > 1_000_000) {
      return { ok: false, error: 'Enter an extra monthly payment of $1,000,000 or less.' };
    }
    return { ok: true, cents: Math.round(dollars * 100) };
  }

  function commitExtraPayment() {
    const parsed = parseExtraDraft(extraDraft);
    if (!parsed.ok) {
      extraInputError = parsed.error;
      return;
    }
    extraInputError = null;
    if (parsed.cents === extraPaymentCents && !errorMsg && plan !== null) {
      return;
    }
    extraPaymentCents = parsed.cents;
    statusNotice =
      parsed.cents === undefined
        ? 'Cleared extra monthly what-if payment.'
        : `Applied +$${(parsed.cents / 100).toFixed(2)}/mo extra payment.`;
    void fetchPlan(true);
  }

  function handleExtraSubmit(e: SubmitEvent) {
    e.preventDefault();
    commitExtraPayment();
  }

  function handleExtraReset() {
    extraDraft = '';
    extraInputError = null;
    if (extraPaymentCents === undefined) return;
    extraPaymentCents = undefined;
    statusNotice = 'Cleared extra monthly what-if payment.';
    void fetchPlan(true);
  }

  function handleOverrideChange(e: Event) {
    const next = (e.currentTarget as HTMLSelectElement).value;
    if (next === payFirstDebtId) return;
    payFirstDebtId = next;
    const chosen = debtOptions.find((d) => d.debtId === next);
    statusNotice = chosen
      ? `Updated plan: ${chosen.name} receives extra payments first.`
      : 'Cleared pay-first override.';
    void fetchPlan(true);
  }

  function handleFix(target: Resolved<unknown>) {
    const active = document.activeElement as HTMLElement | null;
    const numBtn =
      active?.closest('.cp-num-wrap')?.querySelector<HTMLElement>('.cp-num-btn') ??
      pageHeadingEl;
    activeFix = {
      spec: resolveAssumptionTarget(target, cards),
      returnFocusEl: active,
      fallbackFocusEl: numBtn,
    };
  }

  async function handleFixSaved(confirmation: string) {
    await fetchPlan(true);
    statusNotice = confirmation;
  }

  let orderedDebts = $derived(
    plan ? [...plan.debts].sort((a, b) => a.order - b.order) : [],
  );

  let cardById = $derived(new Map(cards.map((c) => [c.id, c])));

  let promoDebtSchedule = $derived(
    plan?.promoCliff
      ? plan.debts.find((d) => d.debtId === plan?.promoCliff?.debtId)
      : undefined,
  );
  let promoCard = $derived(
    plan?.promoCliff ? cardById.get(plan.promoCliff.debtId) : undefined,
  );

  let extraDescribedBy = $derived(
    extraInputError ? `${extraHelperId} ${extraErrorId}` : extraHelperId,
  );
</script>

<div class="debts-page">
  <header class="page-header">
    <h1 bind:this={pageHeadingEl} tabindex="-1">Debts</h1>
    <p class="page-subtitle">
      Compare payoff goals and test monthly what-ifs. Every figure shows its underlying math.
    </p>
  </header>

  <div class="live-status" role="status" aria-live="polite">
    {#if loading && !plan}
      <p class="loading-banner">Calculating payoff schedule…</p>
    {:else if statusNotice}
      <p class="confirmation-banner">{statusNotice}</p>
    {/if}
  </div>

  {#if errorMsg}
    <div class="error-banner" role="alert">
      <p>{errorMsg}</p>
      <button type="button" class="retry-btn" onclick={() => fetchPlan()}>
        Try again
      </button>
    </div>
  {/if}

  <section class="controls-panel" aria-labelledby="debts-controls-heading">
    <h2 id="debts-controls-heading" class="controls-heading">Goal &amp; what-ifs</h2>

    <fieldset class="goal-fieldset">
      <legend class="field-label">Payoff goal</legend>
      <div class="goal-segmented">
        <label
          class="goal-option"
          class:goal-option--selected={goal === 'least-interest'}
        >
          <input
            type="radio"
            name={`debt-goal-${uid}`}
            value="least-interest"
            checked={goal === 'least-interest'}
            onchange={() => handleGoalChange('least-interest')}
          />
          <span class="goal-option-title">Least interest</span>
          <span class="goal-option-desc">
            Prioritizes expiring deferred-interest promos, then highest APR balances.
          </span>
        </label>

        <label
          class="goal-option"
          class:goal-option--selected={goal === 'free-cash-soonest'}
        >
          <input
            type="radio"
            name={`debt-goal-${uid}`}
            value="free-cash-soonest"
            checked={goal === 'free-cash-soonest'}
            onchange={() => handleGoalChange('free-cash-soonest')}
          />
          <span class="goal-option-title">Free up monthly cash soonest</span>
          <span class="goal-option-desc">
            Prioritizes balances that clear in the fewest monthly payments.
          </span>
        </label>
      </div>
    </fieldset>

    <div class="whatif-grid">
      <form class="whatif-field" novalidate onsubmit={handleExtraSubmit}>
        <label for={extraInputId} class="field-label">
          Extra monthly payment ($)
        </label>
        <div class="extra-input-row">
          <input
            id={extraInputId}
            class="field-input"
            type="number"
            min="0"
            step="0.01"
            inputmode="decimal"
            placeholder="0.00"
            value={extraDraft}
            aria-describedby={extraDescribedBy}
            {...(extraInputError ? { 'aria-invalid': 'true' as const } : {})}
            oninput={(e) => {
              extraDraft = (e.currentTarget as HTMLInputElement).value;
              if (extraInputError) extraInputError = null;
            }}
            onchange={commitExtraPayment}
          />
          <button type="submit" class="apply-btn">Apply</button>
          {#if extraPaymentCents !== undefined}
            <button type="button" class="reset-btn" onclick={handleExtraReset}>
              Clear
            </button>
          {/if}
        </div>
        <p id={extraHelperId} class="field-helper">
          Added on top of the baseline extra monthly budget when applied.
        </p>
        {#if extraInputError}
          <p id={extraErrorId} class="field-error" role="alert">{extraInputError}</p>
        {/if}
      </form>

      <div class="whatif-field">
        <label for={payFirstId} class="field-label">
          Pay this one off first
        </label>
        <select
          id={payFirstId}
          class="field-input"
          value={payFirstDebtId}
          onchange={handleOverrideChange}
        >
          <option value="">No override</option>
          {#each debtOptions as opt (opt.debtId)}
            <option value={opt.debtId}>{opt.name}</option>
          {/each}
        </select>
        <p class="field-helper">
          Directs extra monthly dollars to the selected account before goal order.
        </p>
      </div>
    </div>
  </section>

  {#if plan}
    <section class="summary-section" aria-labelledby="debts-summary-heading">
      <h2 id="debts-summary-heading" class="section-heading">Plan outcome</h2>
      <p class="neutral-lead">
        With this goal{payFirstDebtId ? ' and override' : ''}, all tracked debts reach $0.00 by
        <Num
          r={plan.payoffDate}
          kind="date"
          contextLabel="Debt-free date"
          onfix={handleFix}
          {rpcClient}
        />
        with
        <Num
          r={plan.totalInterest}
          kind="money"
          contextLabel="Total interest"
          onfix={handleFix}
          {rpcClient}
        />
        in total interest.
      </p>

      <div class="summary-cards">
        <div class="summary-stat">
          <span class="stat-label">Total interest</span>
          <div class="stat-value">
            <Num
              r={plan.totalInterest}
              kind="money"
              contextLabel="Total interest summary"
              onfix={handleFix}
              {rpcClient}
            />
          </div>
        </div>

        <div class="summary-stat">
          <span class="stat-label">Debt-free date</span>
          <div class="stat-value">
            <Num
              r={plan.payoffDate}
              kind="date"
              contextLabel="Debt-free date summary"
              onfix={handleFix}
              {rpcClient}
            />
          </div>
        </div>

        <div class="summary-stat">
          <span class="stat-label">Extra monthly budget</span>
          <div class="stat-value">
            <Num
              r={plan.extraBudget}
              kind="money"
              contextLabel="Extra monthly budget"
              onfix={handleFix}
              {rpcClient}
            />
          </div>
        </div>
      </div>
    </section>

    {#if plan.promoCliff}
      <PromoCliffBanner
        promoCliff={plan.promoCliff}
        {...(promoDebtSchedule ? { debtSchedule: promoDebtSchedule } : {})}
        {...(promoCard ? { card: promoCard } : {})}
        onfix={handleFix}
        {rpcClient}
      />
    {/if}

    <section class="debts-list-section" aria-labelledby="debts-order-heading">
      <div class="list-header">
        <h2 id="debts-order-heading" class="section-heading">Payoff order &amp; schedules</h2>
        <p class="list-note">
          Ordered from Priority #1 (receives extra payments first) to last paid off.
        </p>
      </div>

      <div class="debts-stack">
        {#each orderedDebts as debt (debt.debtId)}
          {@const matchedCard = cardById.get(debt.debtId)}
          <DebtScheduleCard
            {debt}
            {...(matchedCard ? { card: matchedCard } : {})}
            onfix={handleFix}
            {rpcClient}
          />
        {/each}
      </div>
    </section>
  {/if}

  {#if activeFix}
    <FixAssumptionSheet
      spec={activeFix.spec}
      {rpcClient}
      returnFocusEl={activeFix.returnFocusEl}
      fallbackFocusEl={activeFix.fallbackFocusEl}
      onclose={() => {
        activeFix = null;
      }}
      onsaved={handleFixSaved}
    />
  {/if}
</div>

<style>
  .debts-page {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-5);
    min-width: 0;
  }

  .page-header {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-1);
  }

  h1 {
    margin: 0;
    font-size: 1.5rem;
    line-height: 1.25;
  }

  h1:focus {
    outline: none;
  }

  .page-subtitle {
    margin: 0;
    color: var(--cp-text-secondary);
    font-size: 0.9375rem;
  }

  .live-status:empty {
    display: none;
  }

  .loading-banner {
    margin: 0;
    padding: var(--cp-space-3) var(--cp-space-4);
    background: var(--cp-surface);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-md);
    color: var(--cp-text-secondary);
    font-size: 0.9375rem;
  }

  .confirmation-banner {
    margin: 0;
    padding: var(--cp-space-3) var(--cp-space-4);
    background: var(--cp-badge-user-bg);
    border: 1px solid var(--cp-badge-user-border);
    color: var(--cp-badge-user-text);
    border-radius: var(--cp-radius-md);
    font-size: 0.9375rem;
    font-weight: 600;
  }

  .error-banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--cp-space-3);
    padding: var(--cp-space-3) var(--cp-space-4);
    background: var(--color-danger-bg);
    color: var(--color-danger);
    border: 1px solid var(--color-danger);
    border-radius: var(--cp-radius-md);
    font-size: 0.9375rem;
  }

  .error-banner p {
    margin: 0;
  }

  .retry-btn {
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: var(--cp-space-2) var(--cp-space-3);
    background: var(--cp-surface);
    color: var(--color-danger);
    border: 1px solid var(--color-danger);
    border-radius: var(--cp-radius-md);
    font-weight: 600;
    cursor: pointer;
  }

  .controls-panel {
    background: var(--cp-surface);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-lg);
    padding: var(--cp-space-4);
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-4);
    min-width: 0;
  }

  .controls-heading,
  .section-heading {
    margin: 0;
    font-size: 1.1875rem;
    line-height: 1.3;
  }

  .goal-fieldset {
    border: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-2);
    min-width: 0;
  }

  .goal-fieldset legend {
    padding: 0;
    margin-bottom: var(--cp-space-2);
  }

  .goal-segmented {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--cp-space-2);
  }

  @media (min-width: 640px) {
    .goal-segmented {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .goal-option {
    position: relative;
    min-height: var(--cp-tap-min);
    padding: var(--cp-space-3);
    background: var(--cp-surface-subtle);
    border: 2px solid var(--cp-border);
    border-radius: var(--cp-radius-md);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }

  .goal-option input[type='radio'] {
    position: absolute;
    opacity: 0;
    width: 1px;
    height: 1px;
    margin: 0;
  }

  .goal-option:focus-within {
    outline: 2px solid var(--cp-focus-ring);
    outline-offset: 2px;
  }

  .goal-option--selected {
    background: var(--color-accent-subtle);
    border-color: var(--color-accent);
  }

  .goal-option-title {
    font-size: 0.9375rem;
    font-weight: 700;
    color: var(--cp-text);
  }

  .goal-option--selected .goal-option-title {
    color: var(--color-accent-strong);
  }

  .goal-option-desc {
    font-size: 0.8125rem;
    color: var(--cp-text-secondary);
  }

  .whatif-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--cp-space-4);
  }

  @media (min-width: 680px) {
    .whatif-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .whatif-field {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-1);
    min-width: 0;
  }

  .field-label {
    font-size: 0.9375rem;
    font-weight: 700;
    color: var(--cp-text);
  }

  .extra-input-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cp-space-2);
    align-items: center;
  }

  .extra-input-row .field-input {
    flex: 1 1 8rem;
    min-width: 0;
  }

  .field-input {
    min-height: var(--cp-tap-min);
    width: 100%;
    padding: var(--cp-space-2) var(--cp-space-3);
    background: var(--cp-surface);
    color: var(--cp-text);
    border: 1px solid var(--cp-border-interactive);
    border-radius: var(--cp-radius-md);
    font-size: 1rem;
    font-variant-numeric: tabular-nums;
  }

  .field-input[aria-invalid='true'] {
    border-color: var(--color-danger);
  }

  .apply-btn,
  .reset-btn {
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: var(--cp-space-2) var(--cp-space-3);
    border-radius: var(--cp-radius-md);
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
  }

  .apply-btn {
    background: var(--color-accent);
    color: var(--color-accent-contrast);
    border: 1px solid var(--color-accent);
  }

  .reset-btn {
    background: var(--cp-surface-subtle);
    color: var(--cp-text);
    border: 1px solid var(--cp-border);
  }

  .field-helper {
    margin: 0;
    font-size: 0.8125rem;
    color: var(--cp-text-muted);
  }

  .field-error {
    margin: var(--cp-space-1) 0 0;
    padding: var(--cp-space-2) var(--cp-space-3);
    border-radius: var(--cp-radius-md);
    background: var(--color-danger-bg);
    color: var(--color-danger);
    border: 1px solid var(--color-danger);
    font-size: 0.875rem;
    font-weight: 500;
  }

  .summary-section,
  .debts-list-section {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-3);
    min-width: 0;
  }

  .neutral-lead {
    margin: 0;
    font-size: 0.9375rem;
    line-height: 1.6;
    color: var(--cp-text);
  }

  .summary-cards {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--cp-space-3);
  }

  @media (min-width: 640px) {
    .summary-cards {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  .summary-stat {
    background: var(--cp-surface);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-lg);
    padding: var(--cp-space-3) var(--cp-space-4);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--cp-space-2);
    min-width: 0;
  }

  .stat-label {
    font-size: 0.75rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--cp-text-muted);
  }

  .stat-value {
    font-size: 1.125rem;
  }

  .list-header {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-1);
  }

  .list-note {
    margin: 0;
    font-size: 0.875rem;
    color: var(--cp-text-muted);
  }

  .debts-stack {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-3);
  }
</style>
