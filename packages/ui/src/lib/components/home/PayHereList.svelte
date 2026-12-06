<script lang="ts">
  import type { Resolved } from '@clearpath/contract';
  import type { RpcClient } from '../../rpc/client';
  import type { PayItem } from '../../rpc/types';
  import Num from '../Num.svelte';

  interface Props {
    items: PayItem[];
    onfix: (r: Resolved<unknown>) => void;
    rpcClient: Pick<RpcClient, 'sources'>;
  }

  let { items, onfix, rpcClient }: Props = $props();

  const REASON_LABELS: Record<PayItem['reason'], string> = {
    'promo-payoff': 'Promo payoff target',
    'extra-target': 'Extra payment target',
    minimum: 'Minimum payment',
  };
</script>

<ul class="pay-list">
  {#each items as item (item.id)}
    <li class="pay-card" data-testid={`pay-item-${item.debtId}`}>
      <div class="pay-card-top">
        <div class="pay-title-group">
          <span class="pay-name">{item.label}</span>
          <span
            class="pay-reason"
            class:pay-reason--target={item.reason !== 'minimum'}
          >
            {REASON_LABELS[item.reason]}
          </span>
        </div>

        <div class="pay-amount">
          <Num
            r={item.amount}
            kind="money"
            contextLabel={`${item.label} payment`}
            {onfix}
            {rpcClient}
          />
        </div>
      </div>

      <div class="pay-due-row">
        <span class="pay-due-label">Due</span>
        <Num
          r={item.dueOn}
          kind="date"
          contextLabel={`${item.label} due date`}
          {onfix}
          {rpcClient}
        />
      </div>
    </li>
  {/each}
</ul>

<style>
  .pay-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-3);
  }

  .pay-card {
    background: var(--cp-surface);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-lg);
    padding: var(--cp-space-4);
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-3);
  }

  .pay-card-top {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--cp-space-2);
  }

  .pay-title-group {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--cp-space-1);
    min-width: 0;
  }

  .pay-name {
    font-size: 1rem;
    font-weight: 700;
    color: var(--cp-text);
  }

  .pay-reason {
    display: inline-flex;
    align-items: center;
    padding: 0.125rem 0.5rem;
    border-radius: var(--cp-radius-pill);
    font-size: 0.75rem;
    font-weight: 600;
    background: var(--cp-surface-subtle);
    color: var(--cp-text-secondary);
    border: 1px solid var(--cp-border-subtle);
  }

  .pay-reason--target {
    background: var(--cp-badge-statement-bg);
    color: var(--cp-badge-statement-text);
    border-color: var(--cp-badge-statement-border);
  }

  .pay-amount {
    font-size: 1.0625rem;
  }

  .pay-due-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--cp-space-2);
    padding-top: var(--cp-space-2);
    border-top: 1px solid var(--cp-border-subtle);
    font-size: 0.875rem;
  }

  .pay-due-label {
    font-weight: 600;
    color: var(--cp-text-muted);
  }
</style>
