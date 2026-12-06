<script lang="ts">
  import type { Resolved } from '@clearpath/contract';
  import type { RpcClient } from '../../rpc/client';
  import type { QueueAction, QueueCard } from '../../rpc/types';
  import Num from '../Num.svelte';

  interface Props {
    card: QueueCard;
    busy: boolean;
    onResolve: (card: QueueCard, action: QueueAction) => void;
    onfix: (r: Resolved<unknown>) => void;
    rpcClient: Pick<RpcClient, 'sources'>;
  }

  let { card, busy, onResolve, onfix, rpcClient }: Props = $props();

  let titleId = $derived(`queue-card-title-${card.id}`);

  const KIND_BADGES: Record<QueueCard['kind'], string> = {
    'still-using-card': 'Card check',
    'promo-ending': 'Promo window',
    'confirm-assumption': 'Assumption check',
    'import-review': 'Imported items',
  };
</script>

<article
  class="queue-card"
  aria-labelledby={titleId}
  data-testid={`queue-card-${card.id}`}
>
  <div class="queue-card-header">
    <span class="queue-kind">{KIND_BADGES[card.kind]}</span>
    <h3 id={titleId} class="queue-title">{card.title}</h3>
  </div>

  <p class="queue-body">{card.body}</p>

  {#if card.figure}
    <div class="queue-figure">
      <span class="queue-figure-label">
        {card.kind === 'still-using-card'
          ? 'Credit limit'
          : card.kind === 'promo-ending'
            ? 'Deferred interest accrued'
            : 'Current figure'}
      </span>
      <Num
        r={card.figure}
        kind="money"
        contextLabel={card.title}
        {onfix}
        {rpcClient}
      />
    </div>
  {/if}

  <div class="queue-actions">
    {#if card.kind === 'still-using-card'}
      <button
        type="button"
        class="q-btn q-btn--primary"
        aria-describedby={titleId}
        disabled={busy}
        onclick={() => onResolve(card, 'still-using')}
      >
        Still using
      </button>
      <button
        type="button"
        class="q-btn q-btn--secondary"
        aria-describedby={titleId}
        disabled={busy}
        onclick={() => onResolve(card, 'not-using')}
      >
        Not using
      </button>
    {/if}
    <button
      type="button"
      class="q-btn q-btn--ghost"
      aria-describedby={titleId}
      disabled={busy}
      onclick={() => onResolve(card, 'dismiss')}
    >
      Dismiss
    </button>
  </div>
</article>

<style>
  .queue-card {
    background: var(--cp-surface);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-lg);
    padding: var(--cp-space-4);
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-3);
  }

  .queue-card-header {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--cp-space-1);
  }

  .queue-kind {
    font-size: 0.75rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--cp-text-muted);
  }

  .queue-title {
    margin: 0;
    font-size: 1.0625rem;
    font-weight: 700;
    color: var(--cp-text);
    line-height: 1.3;
  }

  .queue-body {
    margin: 0;
    font-size: 0.9375rem;
    color: var(--cp-text-secondary);
  }

  .queue-figure {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--cp-space-2);
    padding: var(--cp-space-2) var(--cp-space-3);
    background: var(--cp-surface-subtle);
    border: 1px solid var(--cp-border-subtle);
    border-radius: var(--cp-radius-md);
  }

  .queue-figure-label {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--cp-text-secondary);
  }

  .queue-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cp-space-2);
  }

  .q-btn {
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: var(--cp-space-2) var(--cp-space-3);
    border-radius: var(--cp-radius-md);
    font-size: 0.9375rem;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid transparent;
    flex: 1 1 auto;
    text-align: center;
  }

  @media (min-width: 560px) {
    .q-btn {
      flex: 0 0 auto;
    }
  }

  .q-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .q-btn--primary {
    background: var(--color-accent);
    color: var(--color-accent-contrast);
    border-color: var(--color-accent);
  }

  .q-btn--secondary {
    background: var(--cp-surface);
    color: var(--cp-text);
    border-color: var(--cp-border-interactive);
  }

  .q-btn--ghost {
    background: var(--cp-surface-subtle);
    color: var(--cp-text-secondary);
    border-color: var(--cp-border);
  }
</style>
