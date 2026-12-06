<script lang="ts">
  import { onMount } from 'svelte';
  import Num from '../lib/components/Num.svelte';
  import { formatIsoDate } from '../lib/components/format';
  import CategoryFixSheet from '../lib/components/spending/CategoryFixSheet.svelte';
  import OverspendCards from '../lib/components/spending/OverspendCards.svelte';
  import SpendCategoryList from '../lib/components/spending/SpendCategoryList.svelte';
  import SubscriptionSection from '../lib/components/spending/SubscriptionSection.svelte';
  import {
    buildCategoryOptions,
    getCategoryLabel,
    sharePercent,
  } from '../lib/components/spending/categories';
  import { rpc, type RpcClient } from '../lib/rpc/client';
  import type { SpendingSummary, Transaction } from '../lib/rpc/types';

  interface Props {
    rpcClient?: RpcClient;
  }

  let { rpcClient = rpc }: Props = $props();

  let summary = $state<SpendingSummary | null>(null);
  let transactions = $state<Transaction[]>([]);
  let loading = $state(true);
  let loadError = $state<string | null>(null);
  let statusMessage = $state('');

  let activeTxn = $state<Transaction | null>(null);
  let activeTriggerEl = $state<HTMLElement | null>(null);

  const categoryOptions = $derived(
    summary ? buildCategoryOptions(summary.spendByCategory.categories) : [],
  );

  const peakMonthlyCents = $derived.by(() => {
    if (!summary || summary.monthlySeries.length === 0) return 0;
    return Math.max(...summary.monthlySeries.map((m) => m.total.value), 0);
  });

  let fetchSeq = 0;

  /** Returns true when this call's data was applied (false on error; a superseded call yields to the newer fetch and reports true). */
  async function fetchSpendingData(showSpinner: boolean): Promise<boolean> {
    const seq = ++fetchSeq;
    if (showSpinner) {
      loading = true;
    }
    loadError = null;
    try {
      // Both reads start together so they reflect the same moment; the month filter is applied
      // client-side because the month is only known from the summary.
      const [sp, allTxns] = await Promise.all([
        rpcClient.getSpending(),
        rpcClient.getTransactions(),
      ]);
      if (seq !== fetchSeq) return true;
      summary = sp;
      transactions = allTxns.filter((t) => t.date.startsWith(sp.month));
      return true;
    } catch (err) {
      if (seq !== fetchSeq) return true;
      loadError = err instanceof Error ? err.message : 'Unable to load spending summary.';
      return false;
    } finally {
      if (seq === fetchSeq) loading = false;
    }
  }

  onMount(() => {
    void fetchSpendingData(true);
  });

  function openCategorySheet(txn: Transaction, triggerEl: HTMLElement) {
    activeTxn = txn;
    activeTriggerEl = triggerEl;
  }

  function closeCategorySheet() {
    activeTxn = null;
    activeTriggerEl = null;
  }

  async function handleSaveCategory(choice: { categoryId: string; applyRule: boolean }) {
    if (!activeTxn) return;
    const targetTxn = activeTxn;
    await rpcClient.setTxnCategory(targetTxn.id, choice.categoryId);
    if (choice.applyRule) {
      await rpcClient.setCategoryRule({
        merchant: targetTxn.merchant,
        categoryId: choice.categoryId,
      });
    }
    const refreshed = await fetchSpendingData(false);
    closeCategorySheet();
    if (!refreshed) {
      statusMessage = `Saved the category for ${targetTxn.merchant}, but the spending view could not be refreshed. Try again to see updated totals.`;
      return;
    }
    const label = getCategoryLabel(choice.categoryId);
    statusMessage = choice.applyRule
      ? `Categorized ${targetTxn.merchant} as ${label} for all transactions.`
      : `Categorized ${targetTxn.merchant} as ${label} for this transaction.`;
  }
</script>

<section class="spending-page">
  <header class="page-header">
    <h1>Spending</h1>
    <p class="page-sub">Where your money goes by category, merchant, and recurring charges.</p>
  </header>

  <div
    class="status-region"
    class:loading-box={loading}
    class:status-region--visible={!loading && statusMessage.length > 0}
    role="status"
    aria-live="polite"
  >
    {#if loading}
      Loading spending data…
    {:else if statusMessage}
      {statusMessage}
    {/if}
  </div>

  {#if !loading && loadError}
    <div class="error-box" role="alert">
      <p class="error-text">{loadError}</p>
      <button type="button" class="btn-retry" onclick={() => fetchSpendingData(true)}>
        Try again
      </button>
    </div>
  {:else if !loading && summary}
    <OverspendCards flags={summary.overspendFlags} {rpcClient} />

    <SpendCategoryList
      spendByCategory={summary.spendByCategory}
      {transactions}
      {rpcClient}
      onpicktxn={openCategorySheet}
    />

    <div class="two-col">
      <section class="panel" aria-labelledby="monthly-series-heading">
        <div class="panel-header">
          <h2 id="monthly-series-heading">Monthly spending</h2>
          <p class="panel-sub">Month-over-month totals (transfers and inflows excluded).</p>
        </div>

        {#if summary.monthlySeries.length === 0}
          <div class="empty-surreal">
            <p class="empty-kicker">✦ NO MONTHLY SERIES</p>
            <p>Import statements to compare monthly totals.</p>
          </div>
        {:else}
          <ul class="month-list">
            {#each summary.monthlySeries as item (item.month)}
              {@const pct = sharePercent(item.total.value, peakMonthlyCents)}
              {@const isCurrent = item.month === summary.month}
              <li class="month-row">
                <div class="month-top">
                  <span class="month-name">
                    {formatIsoDate(item.month)}
                    {#if isCurrent}
                      <span class="current-tag">Current</span>
                    {/if}
                  </span>
                  <span class="month-right">
                    <span class="month-pct">{pct}% of peak</span>
                    <Num r={item.total} kind="money" {rpcClient} />
                  </span>
                </div>
                <div class="month-track" aria-hidden="true">
                  <div class="month-fill" style="width: {pct}%"></div>
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </section>

      <section class="panel" aria-labelledby="top-merchants-heading">
        <div class="panel-header">
          <h2 id="top-merchants-heading">Top merchants</h2>
          <p class="panel-sub">Largest cumulative outflows across statement months.</p>
        </div>

        {#if summary.topMerchants.length === 0}
          <div class="empty-surreal">
            <p class="empty-kicker">✦ QUIET REGISTER</p>
            <p>No merchant spend recorded yet.</p>
          </div>
        {:else}
          <ol class="merchant-list">
            {#each summary.topMerchants as m, idx (m.merchant)}
              <li class="merchant-row">
                <div class="merchant-info">
                  <span class="merchant-rank">#{idx + 1}</span>
                  <div class="merchant-text">
                    <strong class="merchant-name">{m.merchant}</strong>
                    <span class="merchant-count">
                      {m.count} {m.count === 1 ? 'charge' : 'charges'}
                    </span>
                  </div>
                </div>
                <Num r={m.total} kind="money" {rpcClient} />
              </li>
            {/each}
          </ol>
        {/if}
      </section>
    </div>

    <SubscriptionSection
      reviews={summary.reviewSubscriptions}
      recurring={summary.recurring}
      {rpcClient}
    />
  {/if}

  {#if activeTxn}
    <CategoryFixSheet
      txn={activeTxn}
      options={categoryOptions}
      {...(activeTriggerEl ? { triggerEl: activeTriggerEl } : {})}
      onclose={closeCategorySheet}
      onsave={handleSaveCategory}
    />
  {/if}
</section>

<style>
  .spending-page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }

  .page-header {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  h1 {
    margin: 0;
    font-size: 1.5rem;
  }

  .page-sub {
    margin: 0;
    color: var(--color-text-muted);
  }

  .status-region {
    min-height: 0;
  }

  .status-region--visible {
    padding: var(--space-3);
    border-radius: var(--radius);
    background: var(--cp-badge-user-bg);
    border: 1px solid var(--cp-badge-user-border);
    color: var(--cp-badge-user-text);
    font-size: 0.875rem;
    font-weight: 600;
  }

  .loading-box {
    padding: var(--space-4);
    border-radius: var(--radius);
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    color: var(--color-text-muted);
  }

  .error-box {
    padding: var(--space-4);
    border-radius: var(--radius);
    background: var(--color-danger-bg);
    border: 1px solid var(--color-danger);
    color: var(--color-danger);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .error-text {
    margin: 0;
    font-weight: 500;
  }

  .btn-retry {
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: 0 var(--space-4);
    border-radius: var(--cp-radius-md);
    border: 1px solid var(--color-danger);
    background: var(--cp-surface);
    color: var(--color-danger);
    font-weight: 600;
    cursor: pointer;
  }

  .two-col {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-4);
  }

  @media (min-width: 720px) {
    .two-col {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .panel {
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
  }

  .panel-header {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  h2 {
    margin: 0;
    font-size: 1.125rem;
  }

  .panel-sub {
    margin: 0;
    font-size: 0.875rem;
    color: var(--color-text-muted);
  }

  .month-list,
  .merchant-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .month-row {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--cp-border-subtle);
    border-radius: var(--radius);
    min-width: 0;
  }

  .month-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .month-name {
    font-weight: 600;
    font-size: 0.9375rem;
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .current-tag {
    font-size: 0.75rem;
    font-weight: 600;
    padding: 0.125rem 0.5rem;
    border-radius: var(--cp-radius-pill);
    background: var(--color-accent-subtle);
    border: 1px solid var(--cp-badge-statement-border);
    color: var(--cp-accent-strong);
  }

  .month-right {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .month-pct {
    font-size: 0.8125rem;
    font-variant-numeric: tabular-nums;
    color: var(--cp-text-secondary);
  }

  .month-track {
    width: 100%;
    height: 0.5rem;
    background: var(--cp-surface-subtle);
    border: 1px solid var(--cp-border-subtle);
    border-radius: var(--cp-radius-pill);
    overflow: hidden;
  }

  .month-fill {
    height: 100%;
    min-width: 2px;
    background: var(--cp-accent);
    border-radius: var(--cp-radius-pill);
  }

  .merchant-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--cp-border-subtle);
    border-radius: var(--radius);
    min-width: 0;
  }

  .merchant-info {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .merchant-rank {
    font-family: var(--font-mono);
    font-size: 0.8125rem;
    font-weight: 700;
    color: var(--cp-text-secondary);
  }

  .merchant-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .merchant-name {
    font-size: 0.9375rem;
    overflow-wrap: anywhere;
  }

  .merchant-count {
    font-size: 0.8125rem;
    color: var(--cp-text-secondary);
  }

  .empty-surreal {
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius);
    background: var(--cp-header-surreal-bg);
    border: 1px solid var(--cp-border-subtle);
  }

  .empty-kicker {
    margin: 0 0 var(--space-1);
    font-family: var(--font-mono);
    font-size: 0.75rem;
    letter-spacing: 0.06em;
    color: var(--cp-accent);
  }

  .empty-surreal p:last-child {
    margin: 0;
    font-size: 0.875rem;
    color: var(--cp-text-secondary);
  }
</style>
