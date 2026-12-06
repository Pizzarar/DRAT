<script lang="ts">
  import type { RpcClient } from '../../rpc/client';
  import type { OverspendFlag } from '../../rpc/types';
  import Num from '../Num.svelte';

  interface Props {
    flags: ReadonlyArray<OverspendFlag>;
    rpcClient: RpcClient;
  }

  let { flags, rpcClient }: Props = $props();
</script>

<section class="panel" aria-labelledby="overspend-heading">
  <div class="panel-header">
    <h2 id="overspend-heading">Above usual this month</h2>
    <p class="panel-sub">
      Categories more than 25% (and at least $25) above their 3-month median, or above a set cap.
    </p>
  </div>

  {#if flags.length === 0}
    <div class="empty-surreal">
      <p class="empty-kicker">✦ STILL WATERS // LEDGER CHECK</p>
      <p>Every category is within its usual 3-month range.</p>
    </div>
  {:else}
    <ul class="flag-list">
      {#each flags as flag (flag.categoryId)}
        <li class="flag-card">
          <p class="flag-sentence">
            <strong>{flag.label}</strong> is above its usual:
            <Num r={flag.thisMonth} kind="money" {rpcClient} /> this month vs
            <Num r={flag.median} kind="money" {rpcClient} /> median (<Num
              r={flag.overBy}
              kind="money"
              {rpcClient}
            /> over median).
          </p>

          <div class="flag-details">
            {#if flag.cap}
              <span class="flag-detail-item">
                Cap: <Num r={flag.cap} kind="money" {rpcClient} />
              </span>
            {/if}
            {#if flag.priorMonths.length > 0}
              <span class="flag-detail-item">
                Prior 3 months:
                {#each flag.priorMonths as pm, idx (idx)}
                  <Num r={pm} kind="money" {rpcClient} />{#if idx < flag.priorMonths.length - 1}<span aria-hidden="true">, </span>{/if}
                {/each}
              </span>
            {/if}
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

  .flag-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .flag-card {
    padding: var(--space-3);
    border-radius: var(--radius);
    background: var(--cp-surface-subtle);
    border: 1px solid var(--cp-border);
    border-left: 4px solid var(--cp-accent);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .flag-sentence {
    margin: 0;
    font-size: 0.9375rem;
    line-height: 1.6;
    color: var(--cp-text);
  }

  .flag-details {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    font-size: 0.8125rem;
    color: var(--cp-text-secondary);
  }

  .flag-detail-item {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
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
