<script lang="ts">
  import type { Resolved } from '@clearpath/contract';
  import type { RpcClient } from '../../rpc/client';
  import type { Card, DebtSchedule } from '../../rpc/types';
  import { formatIsoDate } from '../format';
  import Num from '../Num.svelte';

  interface Props {
    debt: DebtSchedule;
    card?: Card;
    onfix: (r: Resolved<unknown>) => void;
    rpcClient: Pick<RpcClient, 'sources'>;
  }

  let { debt, card, onfix, rpcClient }: Props = $props();

  let expanded = $state(false);
  let schedulePanelId = $derived(`debt-schedule-panel-${debt.debtId}`);
</script>

<article class="debt-card" data-testid={`debt-card-${debt.debtId}`}>
  <header class="debt-card-header">
    <div class="debt-title-row">
      <span class="priority-pill">Priority #{debt.order}</span>
      <h3 class="debt-name">{debt.name}</h3>
    </div>
  </header>

  <dl class="debt-metrics">
    <div class="metric-cell">
      <dt>Payoff date</dt>
      <dd>
        <Num
          r={debt.payoffDate}
          kind="date"
          contextLabel={`${debt.name} payoff date`}
          {onfix}
          {rpcClient}
        />
      </dd>
    </div>

    <div class="metric-cell">
      <dt>Total interest</dt>
      <dd>
        <Num
          r={debt.totalInterest}
          kind="money"
          contextLabel={`${debt.name} total interest`}
          {onfix}
          {rpcClient}
        />
      </dd>
    </div>

    {#if debt.rows[0]}
      <div class="metric-cell">
        <dt>Month 1 payment</dt>
        <dd>
          <Num
            r={debt.rows[0].payment}
            kind="money"
            contextLabel={`${debt.name} month 1 payment`}
            {onfix}
            {rpcClient}
          />
        </dd>
      </div>
    {/if}

    {#if card}
      <div class="metric-cell">
        <dt>APR</dt>
        <dd>
          <Num
            r={card.apr}
            kind="bps"
            contextLabel={`${debt.name} APR`}
            {onfix}
            {rpcClient}
          />
        </dd>
      </div>

      <div class="metric-cell">
        <dt>Minimum payment</dt>
        <dd>
          <Num
            r={card.minPayment}
            kind="money"
            contextLabel={`${debt.name} minimum payment`}
            {onfix}
            {rpcClient}
          />
        </dd>
      </div>
    {/if}
  </dl>

  <div class="schedule-disclosure">
    <button
      type="button"
      class="schedule-toggle"
      aria-expanded={expanded}
      aria-controls={schedulePanelId}
      onclick={() => {
        expanded = !expanded;
      }}
    >
      <span>
        {expanded ? 'Hide' : 'Show'} monthly schedule ({debt.rows.length}
        {debt.rows.length === 1 ? 'month' : 'months'})
      </span>
      <span class="toggle-chevron" aria-hidden="true">{expanded ? '▲' : '▼'}</span>
    </button>

    {#if expanded}
      <div id={schedulePanelId} class="schedule-panel">
        <div class="schedule-desktop-head" aria-hidden="true">
          <span>Month</span>
          <span>Payment</span>
          <span>Interest</span>
          <span>Ending balance</span>
        </div>

        <ol class="schedule-list">
          {#each debt.rows as row (row.month)}
            <li class="schedule-row">
              <div class="row-month">{formatIsoDate(row.month)}</div>
              <div class="row-cell">
                <span class="row-cell-label">Payment</span>
                <Num
                  r={row.payment}
                  kind="money"
                  contextLabel={`${debt.name} ${row.month} payment`}
                  {onfix}
                  {rpcClient}
                />
              </div>
              <div class="row-cell">
                <span class="row-cell-label">Interest</span>
                <Num
                  r={row.interest}
                  kind="money"
                  contextLabel={`${debt.name} ${row.month} interest`}
                  {onfix}
                  {rpcClient}
                />
              </div>
              <div class="row-cell">
                <span class="row-cell-label">Balance</span>
                <Num
                  r={row.balance}
                  kind="money"
                  contextLabel={`${debt.name} ${row.month} ending balance`}
                  {onfix}
                  {rpcClient}
                />
              </div>
            </li>
          {/each}
        </ol>
      </div>
    {/if}
  </div>
</article>

<style>
  .debt-card {
    background: var(--cp-surface);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-lg);
    padding: var(--cp-space-4);
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-3);
    min-width: 0;
  }

  .debt-card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--cp-space-2);
  }

  .debt-title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--cp-space-2);
  }

  .priority-pill {
    display: inline-flex;
    align-items: center;
    padding: 0.125rem 0.5rem;
    border-radius: var(--cp-radius-pill);
    font-size: 0.75rem;
    font-weight: 700;
    background: var(--cp-badge-statement-bg);
    color: var(--cp-badge-statement-text);
    border: 1px solid var(--cp-badge-statement-border);
  }

  .debt-name {
    margin: 0;
    font-size: 1.0625rem;
    font-weight: 700;
    color: var(--cp-text);
  }

  .debt-metrics {
    margin: 0;
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--cp-space-2);
  }

  @media (min-width: 520px) {
    .debt-metrics {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (min-width: 720px) {
    .debt-metrics {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  .metric-cell {
    background: var(--cp-surface-subtle);
    border: 1px solid var(--cp-border-subtle);
    border-radius: var(--cp-radius-md);
    padding: var(--cp-space-2) var(--cp-space-3);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--cp-space-1);
    min-width: 0;
  }

  .metric-cell dt {
    font-size: 0.75rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--cp-text-muted);
  }

  .metric-cell dd {
    margin: 0;
  }

  .schedule-disclosure {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-2);
    border-top: 1px solid var(--cp-border-subtle);
    padding-top: var(--cp-space-2);
  }

  .schedule-toggle {
    min-height: var(--cp-tap-min);
    width: 100%;
    padding: var(--cp-space-2) var(--cp-space-3);
    background: var(--cp-surface-subtle);
    color: var(--cp-text);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-md);
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--cp-space-2);
    text-align: left;
  }

  .toggle-chevron {
    font-size: 0.75rem;
    color: var(--cp-text-secondary);
  }

  .schedule-panel {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-2);
  }

  .schedule-desktop-head {
    display: none;
  }

  .schedule-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-2);
  }

  .schedule-row {
    background: var(--cp-surface-subtle);
    border: 1px solid var(--cp-border-subtle);
    border-radius: var(--cp-radius-md);
    padding: var(--cp-space-2) var(--cp-space-3);
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-2);
  }

  .row-month {
    font-size: 0.875rem;
    font-weight: 700;
    color: var(--cp-text);
  }

  .row-cell {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--cp-space-2);
  }

  .row-cell-label {
    font-size: 0.8125rem;
    color: var(--cp-text-secondary);
    font-weight: 500;
  }

  @media (min-width: 720px) {
    .schedule-desktop-head {
      display: grid;
      grid-template-columns: 8.5rem repeat(3, minmax(0, 1fr));
      gap: var(--cp-space-2);
      padding: var(--cp-space-2) var(--cp-space-3);
      font-size: 0.75rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--cp-text-muted);
    }

    .schedule-row {
      display: grid;
      grid-template-columns: 8.5rem repeat(3, minmax(0, 1fr));
      align-items: center;
      gap: var(--cp-space-2);
    }

    .row-cell-label {
      display: none;
    }
  }
</style>
