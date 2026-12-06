<script lang="ts">
  import type { RpcClient } from '../../rpc/client';
  import type { SavingsGoal } from '../../rpc/types';
  import Num from '../Num.svelte';
  import { goalProgressPercent } from './validation';

  interface Props {
    goal: SavingsGoal;
    rpcClient: RpcClient;
    onedit: (goal: SavingsGoal, triggerEl: HTMLElement) => void;
  }

  let { goal, rpcClient, onedit }: Props = $props();

  let editBtnEl = $state<HTMLButtonElement | null>(null);
  const headingId = $derived(`goal-card-title-${goal.id}`);
  const pct = $derived(goalProgressPercent(goal.saved.value, goal.target.value));

  function handleFixAssumed() {
    if (editBtnEl) {
      onedit(goal, editBtnEl);
    }
  }
</script>

<article class="goal-card" aria-labelledby={headingId}>
  <div class="goal-top">
    <h2 id={headingId} class="goal-name">{goal.name}</h2>
    <button
      bind:this={editBtnEl}
      type="button"
      class="btn-edit"
      aria-label="Edit {goal.name}"
      onclick={(e) => onedit(goal, e.currentTarget)}
    >
      Edit
    </button>
  </div>

  <div class="progress-block">
    <div class="progress-header">
      <span class="progress-text">{pct}% funded</span>
      <span class="progress-amounts">
        <Num r={goal.saved} kind="money" {rpcClient} />
        <span class="progress-of">of</span>
        <Num r={goal.target} kind="money" {rpcClient} />
      </span>
    </div>

    <div
      class="progress-track"
      role="progressbar"
      aria-label="{goal.name} progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-valuetext="{pct}% funded"
    >
      <div class="progress-fill" style="width: {pct}%"></div>
    </div>
  </div>

  <dl class="goal-metrics">
    <div class="metric-box">
      <dt>Monthly contribution</dt>
      <dd>
        <Num
          r={goal.monthlyContribution}
          kind="money"
          {rpcClient}
          onfix={handleFixAssumed}
        />
      </dd>
    </div>

    <div class="metric-box">
      <dt>Projected date</dt>
      <dd>
        <Num
          r={goal.projectedDate}
          kind="date"
          {rpcClient}
          onfix={handleFixAssumed}
        />
      </dd>
    </div>

    <div class="metric-box">
      <dt>Target date</dt>
      <dd>
        <Num r={goal.targetDate} kind="date" {rpcClient} />
      </dd>
    </div>

    <div class="metric-box">
      <dt>Needed per month (for target date)</dt>
      <dd>
        <Num r={goal.monthlyNeeded} kind="money" {rpcClient} />
      </dd>
    </div>
  </dl>
</article>

<style>
  .goal-card {
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }

  .goal-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .goal-name {
    margin: 0;
    font-size: 1.125rem;
    overflow-wrap: anywhere;
  }

  .btn-edit {
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: 0 var(--space-3);
    border-radius: var(--cp-radius-md);
    border: 1px solid var(--cp-border);
    background: var(--cp-surface-subtle);
    color: var(--cp-text);
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .btn-edit:hover {
    background: var(--cp-surface-interactive-hover);
    border-color: var(--cp-accent);
  }

  .progress-block {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .progress-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .progress-text {
    font-size: 0.875rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--cp-text);
  }

  .progress-amounts {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
    font-size: 0.875rem;
  }

  .progress-of {
    color: var(--cp-text-secondary);
  }

  .progress-track {
    width: 100%;
    height: 0.75rem;
    background: var(--cp-surface-subtle);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-pill);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    min-width: 2px;
    background: var(--color-accent);
    border-radius: var(--cp-radius-pill);
  }

  .goal-metrics {
    margin: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-3);
  }

  @media (min-width: 720px) {
    .goal-metrics {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .metric-box {
    padding: var(--space-3);
    border-radius: var(--radius);
    background: var(--cp-surface-subtle);
    border: 1px solid var(--cp-border-subtle);
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
  }

  dt {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--cp-text-secondary);
  }

  dd {
    margin: 0;
  }
</style>
