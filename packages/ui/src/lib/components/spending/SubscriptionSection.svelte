<script lang="ts">
  import type { RpcClient } from '../../rpc/client';
  import type { RecurringCharge, SubscriptionReview } from '../../rpc/types';
  import Num from '../Num.svelte';
  import { formatCadence } from './categories';

  interface Props {
    reviews: ReadonlyArray<SubscriptionReview>;
    recurring: ReadonlyArray<RecurringCharge>;
    rpcClient: RpcClient;
  }

  let { reviews, recurring, rpcClient }: Props = $props();

  const sortedReviews = $derived(
    [...reviews].sort((a, b) => (b.flags.length > 0 ? 1 : 0) - (a.flags.length > 0 ? 1 : 0)),
  );
</script>

<section class="panel" aria-labelledby="sub-review-heading">
  <div class="panel-header">
    <h2 id="sub-review-heading">Subscription review</h2>
    <p class="panel-sub">
      Price changes, missed billing cycles, and projected annual totals.
    </p>
  </div>

  {#if sortedReviews.length === 0}
    <div class="empty-surreal">
      <p class="empty-kicker">✦ NO SUBSCRIPTIONS DETECTED</p>
      <p>No recurring subscription series found in statements yet.</p>
    </div>
  {:else}
    <ul class="sub-list">
      {#each sortedReviews as sub (sub.merchant)}
        <li class="sub-card" class:sub-card--flagged={sub.flags.length > 0}>
          <div class="sub-top">
            <div class="sub-title-row">
              <strong class="sub-merchant">{sub.merchant}</strong>
              <span class="cadence-pill">{formatCadence(sub.cadence)}</span>
            </div>
            <div class="flag-badges">
              {#if sub.flags.includes('price-hike')}
                <span class="flag-badge flag-badge--hike">Price hike</span>
              {/if}
              {#if sub.flags.includes('missed-charge')}
                <span class="flag-badge flag-badge--missed">Missed charge</span>
              {/if}
              {#if sub.flags.length === 0}
                <span class="flag-badge flag-badge--steady">Steady</span>
              {/if}
            </div>
          </div>

          {#if sub.flags.includes('price-hike')}
            <p class="sub-detail">
              Latest charge <Num r={sub.latest} kind="money" {rpcClient} />
              {#if sub.previous}
                vs previous <Num r={sub.previous} kind="money" {rpcClient} />
              {/if}
              {#if sub.priceIncreasePct}
                (+<Num r={sub.priceIncreasePct} kind="percent" {rpcClient} />)
              {/if}
            </p>
          {/if}

          {#if sub.flags.includes('missed-charge')}
            <p class="sub-detail">
              Last billed <Num r={sub.lastChargeOn} kind="date" {rpcClient} />{#if sub.overdueSince}
                · expected by <Num r={sub.overdueSince} kind="date" {rpcClient} />
              {/if}
            </p>
          {/if}

          {#if sub.flags.length === 0}
            <p class="sub-detail">
              Latest <Num r={sub.latest} kind="money" {rpcClient} /> on
              <Num r={sub.lastChargeOn} kind="date" {rpcClient} />
            </p>
          {/if}

          <div class="sub-annual">
            <span>Annual cost:</span>
            <Num r={sub.annualCost} kind="money" {rpcClient} />
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<section class="panel" aria-labelledby="recurring-heading">
  <div class="panel-header">
    <h2 id="recurring-heading">Recurring charges</h2>
    <p class="panel-sub">Expected next charge dates based on statement cadence.</p>
  </div>

  {#if recurring.length === 0}
    <div class="empty-surreal">
      <p class="empty-kicker">✦ QUIET CALENDAR</p>
      <p>No recurring charges scheduled.</p>
    </div>
  {:else}
    <ul class="recurring-list">
      {#each recurring as item (item.merchant)}
        <li class="recurring-row">
          <div class="recurring-title">
            <strong>{item.merchant}</strong>
            <span class="cadence-pill">{formatCadence(item.cadence)}</span>
          </div>
          <div class="recurring-figures">
            <span class="fig-pair">
              <span class="fig-label">Latest</span>
              <Num r={item.latest} kind="money" {rpcClient} />
            </span>
            <span class="fig-pair">
              <span class="fig-label">Next expected</span>
              <Num r={item.nextExpectedOn} kind="date" {rpcClient} />
            </span>
            <span class="fig-pair">
              <span class="fig-label">Annual</span>
              <Num r={item.annualCost} kind="money" {rpcClient} />
            </span>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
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

  .sub-list,
  .recurring-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .sub-card,
  .recurring-row {
    padding: var(--space-3);
    border-radius: var(--radius);
    border: 1px solid var(--cp-border-subtle);
    background: var(--cp-surface);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .sub-card--flagged {
    background: var(--cp-surface-subtle);
    border-color: var(--cp-border);
  }

  .sub-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .sub-title-row,
  .recurring-title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .sub-merchant {
    font-size: 0.9375rem;
    overflow-wrap: anywhere;
  }

  .cadence-pill {
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--cp-text-secondary);
    background: var(--cp-surface-subtle);
    border: 1px solid var(--cp-border-subtle);
    padding: 0.125rem 0.5rem;
    border-radius: var(--cp-radius-pill);
  }

  .flag-badges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
  }

  .flag-badge {
    font-size: 0.75rem;
    font-weight: 700;
    padding: 0.125rem 0.5rem;
    border-radius: var(--cp-radius-sm);
    border: 1px solid var(--cp-border);
  }

  .flag-badge--hike {
    background: var(--cp-badge-assumed-bg);
    border-color: var(--cp-badge-assumed-border);
    color: var(--cp-badge-assumed-text);
  }

  .flag-badge--missed {
    background: var(--cp-badge-statement-bg);
    border-color: var(--cp-badge-statement-border);
    color: var(--cp-badge-statement-text);
  }

  .flag-badge--steady {
    background: var(--cp-badge-user-bg);
    border-color: var(--cp-badge-user-border);
    color: var(--cp-badge-user-text);
  }

  .sub-detail {
    margin: 0;
    font-size: 0.875rem;
    line-height: 1.6;
    color: var(--cp-text-secondary);
  }

  .sub-annual {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--cp-text);
  }

  .recurring-figures {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
  }

  .fig-pair {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
    font-size: 0.8125rem;
  }

  .fig-label {
    color: var(--cp-text-secondary);
    font-weight: 500;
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
