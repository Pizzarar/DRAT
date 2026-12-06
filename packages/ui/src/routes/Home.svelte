<script lang="ts">
  import type { Resolved } from '@clearpath/contract';
  import { onMount, tick } from 'svelte';
  import FixAssumptionSheet from '../lib/components/debts/FixAssumptionSheet.svelte';
  import {
    resolveAssumptionTarget,
    type AssumptionEditSpec,
  } from '../lib/components/debts/assumptionTarget';
  import { formatIsoDate } from '../lib/components/format';
  import PayHereList from '../lib/components/home/PayHereList.svelte';
  import QueueCardItem from '../lib/components/home/QueueCardItem.svelte';
  import QueueEmptyState from '../lib/components/home/QueueEmptyState.svelte';
  import Num from '../lib/components/Num.svelte';
  import { rpc, type RpcClient } from '../lib/rpc/client';
  import type { Card, HomeSummary, QueueAction, QueueCard } from '../lib/rpc/types';

  interface Props {
    rpcClient?: RpcClient;
  }

  let { rpcClient = rpc }: Props = $props();

  let summary = $state<HomeSummary | null>(null);
  let cards = $state<Card[]>([]);
  let loading = $state(true);
  let errorMsg = $state<string | null>(null);
  let statusNotice = $state<string | null>(null);
  let resolvingId = $state<string | null>(null);

  let activeFix = $state<{
    spec: AssumptionEditSpec;
    returnFocusEl: HTMLElement | null;
    fallbackFocusEl: HTMLElement | null;
  } | null>(null);

  let pageHeadingEl = $state<HTMLHeadingElement | null>(null);
  let queueHeadingEl = $state<HTMLHeadingElement | null>(null);

  async function loadHome(preserveLoading = false) {
    if (!preserveLoading) {
      loading = true;
    }
    errorMsg = null;
    try {
      const [nextSummary, nextCards] = await Promise.all([
        rpcClient.getHome(),
        rpcClient.getCards(),
      ]);
      summary = nextSummary;
      cards = nextCards;
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Could not load this month’s summary.';
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void loadHome();
  });

  function describeQueueConfirmation(card: QueueCard, action: QueueAction): string {
    const cardLabel = card.debtId
      ? (cards.find((c) => c.id === card.debtId)?.name ?? card.title)
      : card.title;
    if (action === 'still-using') {
      return `Recorded: still using ${cardLabel}.`;
    }
    if (action === 'not-using') {
      return `Recorded: marked ${cardLabel} as unused.`;
    }
    return `Dismissed "${card.title}".`;
  }

  async function handleResolveQueue(card: QueueCard, action: QueueAction) {
    if (resolvingId) return;
    const prevActive = document.activeElement as HTMLElement | null;
    resolvingId = card.id;
    errorMsg = null;
    try {
      await rpcClient.resolveQueueCard(card.id, action);
      const confirmation = describeQueueConfirmation(card, action);
      await loadHome(true);
      statusNotice = confirmation;
      await tick();
      if (!prevActive || !prevActive.isConnected) {
        queueHeadingEl?.focus();
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Could not update queue item.';
    } finally {
      resolvingId = null;
    }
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
    await loadHome(true);
    statusNotice = confirmation;
  }
</script>

<div class="home-page">
  <header class="page-header">
    <h1 bind:this={pageHeadingEl} tabindex="-1">Home</h1>
    <p class="page-subtitle">
      {#if summary}
        This month · {formatIsoDate(summary.month)}
      {:else}
        This month’s payment plan and quick review queue.
      {/if}
    </p>
  </header>

  <div class="live-status" role="status" aria-live="polite">
    {#if loading && !summary}
      <p class="loading-banner">Loading this month’s plan…</p>
    {:else if statusNotice}
      <p class="confirmation-banner">{statusNotice}</p>
    {/if}
  </div>

  {#if errorMsg}
    <div class="error-banner" role="alert">
      <p>{errorMsg}</p>
      <button type="button" class="retry-btn" onclick={() => loadHome()}>
        Try again
      </button>
    </div>
  {/if}

  {#if summary}
    <section class="totals-grid" aria-label="This month's totals">
      <div class="total-card">
        <span class="total-label">Total to pay this month</span>
        <div class="total-figure">
          <Num
            r={summary.totalToPay}
            kind="money"
            contextLabel="Total to pay this month"
            onfix={handleFix}
            {rpcClient}
          />
        </div>
      </div>

      <div class="total-card">
        <span class="total-label">Cash on hand</span>
        <div class="total-figure">
          <Num
            r={summary.cashOnHand}
            kind="money"
            contextLabel="Cash on hand"
            onfix={handleFix}
            {rpcClient}
          />
        </div>
      </div>
    </section>

    <section class="home-section" aria-labelledby="home-pay-heading">
      <div class="section-header">
        <h2 id="home-pay-heading">Pay this month</h2>
        <p class="section-note">Tap any amount or date to inspect how it was calculated.</p>
      </div>
      <PayHereList items={summary.payHere} onfix={handleFix} {rpcClient} />
    </section>

    <section class="home-section" aria-labelledby="home-queue-heading">
      <div class="section-header">
        <h2 bind:this={queueHeadingEl} id="home-queue-heading" tabindex="-1">
          Review queue
          {#if summary.queue.length > 0}
            <span class="queue-count">({summary.queue.length})</span>
          {/if}
        </h2>
      </div>

      {#if summary.queue.length === 0}
        <QueueEmptyState />
      {:else}
        <div class="queue-list">
          {#each summary.queue as card (card.id)}
            <QueueCardItem
              {card}
              busy={resolvingId === card.id}
              onResolve={handleResolveQueue}
              onfix={handleFix}
              {rpcClient}
            />
          {/each}
        </div>
      {/if}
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
  .home-page {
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

  h1:focus,
  h2:focus {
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

  .totals-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--cp-space-3);
  }

  @media (min-width: 560px) {
    .totals-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .total-card {
    background: var(--cp-surface);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-lg);
    padding: var(--cp-space-4);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--cp-space-2);
    min-width: 0;
  }

  .total-label {
    font-size: 0.8125rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--cp-text-muted);
  }

  .total-figure {
    font-size: 1.25rem;
  }

  .home-section {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-3);
    min-width: 0;
  }

  .section-header {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-1);
  }

  h2 {
    margin: 0;
    font-size: 1.1875rem;
    line-height: 1.3;
  }

  .queue-count {
    font-weight: 600;
    color: var(--cp-text-muted);
  }

  .section-note {
    margin: 0;
    font-size: 0.875rem;
    color: var(--cp-text-muted);
  }

  .queue-list {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-3);
  }
</style>
