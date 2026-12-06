<script lang="ts">
  import { derived } from '@clearpath/contract';
  import { onMount } from 'svelte';
  import '../styles/tokens.css';
  import { rpc } from '../rpc/client';
  import type {
    Account,
    Card,
    DebtPlan,
    GoalsSummary,
    HomeSummary,
    SpendingSummary,
  } from '../rpc/types';
  import Num from './Num.svelte';

  let home = $state<HomeSummary | null>(null);
  let plan = $state<DebtPlan | null>(null);
  let goals = $state<GoalsSummary | null>(null);
  let spending = $state<SpendingSummary | null>(null);
  let checking = $state<Account | null>(null);
  let summitCard = $state<Card | null>(null);
  let lastFixNotice = $state<string | null>(null);

  onMount(async () => {
    const [h, p, g, sp, accts, cards] = await Promise.all([
      rpc.getHome(),
      rpc.getDebtPlan({ goal: 'least-interest' }),
      rpc.getGoals(),
      rpc.getSpending(),
      rpc.getAccounts(),
      rpc.getCards(),
    ]);
    home = h;
    plan = p;
    goals = g;
    spending = sp;
    checking = accts[0] ?? null;
    summitCard = cards.find((c) => c.id === 'summit') ?? null;
  });
</script>

<section class="cp-gallery" aria-label="Show the math component gallery">
  <header class="cp-gallery-header">
    <h2>Show the math · Number Gallery</h2>
    <p>Tap any figure to inspect its formula, drill into inputs, or verify statement provenance.</p>
  </header>

  {#if lastFixNotice}
    <p class="cp-gallery-notice" role="status">{lastFixNotice}</p>
  {/if}

  {#if home && plan && goals && spending && checking && summitCard}
    {@const streamFlix = spending.reviewSubscriptions.find((s) => s.priceIncreasePct)}
    {@const activeDebtCount = derived(
      plan.debts.length,
      'cards with balance > 0 + active loans',
      plan.debts.map((d) => d.totalInterest),
      { label: 'Active debts in plan' },
    )}
    <div class="cp-gallery-grid">
      <article class="cp-gallery-card">
        <h3>Derived with nested math</h3>
        <p class="cp-gallery-row">
          <span>Total to pay this month:</span>
          <Num r={home.totalToPay} kind="money" />
        </p>
        <p class="cp-gallery-row">
          <span>Debt-free payoff date:</span>
          <Num r={plan.payoffDate} kind="date" />
        </p>
        {#if streamFlix?.priceIncreasePct}
          <p class="cp-gallery-row">
            <span>StreamFlix price hike:</span>
            <Num r={streamFlix.priceIncreasePct} kind="percent" />
          </p>
        {/if}
      </article>

      <article class="cp-gallery-card">
        <h3>Assumed with range</h3>
        <p class="cp-gallery-row">
          <span>Monthly extra budget:</span>
          <Num
            r={plan.extraBudget}
            kind="money"
            onfix={(item) => {
              lastFixNotice = `Requested edit for "${item.label ?? 'assumed value'}"`;
            }}
          />
        </p>
        <p class="cp-gallery-row">
          <span>Emergency fund projected finish:</span>
          <Num r={goals.goals[0].projectedDate} kind="date" />
        </p>
      </article>

      <article class="cp-gallery-card">
        <h3>Statement with provenance</h3>
        <p class="cp-gallery-row">
          <span>{checking.name}:</span>
          <Num r={checking.balance} kind="money" />
        </p>
        <p class="cp-gallery-row">
          <span>{summitCard.name} APR:</span>
          <Num r={summitCard.apr} kind="percent" />
        </p>
        <p class="cp-gallery-row">
          <span>{summitCard.name} last used:</span>
          <Num r={summitCard.lastUsedOn} kind="date" />
        </p>
        <p class="cp-gallery-row">
          <span>Debt accounts in plan:</span>
          <Num r={activeDebtCount} kind="count" />
        </p>
      </article>
    </div>
  {:else}
    <p>Loading fixture numbers…</p>
  {/if}
</section>

<style>
  .cp-gallery {
    font-family: var(--cp-font-sans);
    color: var(--cp-text);
    background: var(--cp-bg);
    padding: var(--cp-space-4);
    max-width: 56rem;
    margin: 0 auto;
  }

  .cp-gallery-header h2 {
    margin: 0 0 var(--cp-space-1);
    font-size: 1.25rem;
  }

  .cp-gallery-header p {
    margin: 0 0 var(--cp-space-4);
    color: var(--cp-text-secondary);
    font-size: 0.9375rem;
  }

  .cp-gallery-notice {
    margin: 0 0 var(--cp-space-3);
    padding: var(--cp-space-2) var(--cp-space-3);
    background: var(--cp-badge-user-bg);
    border: 1px solid var(--cp-badge-user-border);
    color: var(--cp-badge-user-text);
    border-radius: var(--cp-radius-md);
    font-size: 0.875rem;
    font-weight: 600;
  }

  .cp-gallery-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--cp-space-4);
  }

  @media (min-width: 720px) {
    .cp-gallery-grid {
      grid-template-columns: repeat(3, 1fr);
    }
  }

  .cp-gallery-card {
    background: var(--cp-surface);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-lg);
    padding: var(--cp-space-4);
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-3);
  }

  .cp-gallery-card h3 {
    margin: 0;
    font-size: 1rem;
    color: var(--cp-text);
  }

  .cp-gallery-row {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--cp-space-2);
    font-size: 0.9375rem;
  }
</style>
