<script lang="ts">
  import { onMount } from 'svelte';
  import Num from '../lib/components/Num.svelte';
  import GoalCard from '../lib/components/goals/GoalCard.svelte';
  import GoalEditSheet from '../lib/components/goals/GoalEditSheet.svelte';
  import { rpc, type RpcClient } from '../lib/rpc/client';
  import type { GoalPatch, GoalsSummary, SavingsGoal } from '../lib/rpc/types';

  interface Props {
    rpcClient?: RpcClient;
  }

  let { rpcClient = rpc }: Props = $props();

  let summary = $state<GoalsSummary | null>(null);
  let loading = $state(true);
  let loadError = $state<string | null>(null);
  let statusMessage = $state('');

  let editingGoal = $state<SavingsGoal | null>(null);
  let editTriggerEl = $state<HTMLElement | null>(null);

  let loadSeq = 0;

  async function loadGoals() {
    const seq = ++loadSeq;
    loading = true;
    loadError = null;
    try {
      const next = await rpcClient.getGoals();
      if (seq !== loadSeq) return;
      summary = next;
    } catch (err) {
      if (seq !== loadSeq) return;
      loadError = err instanceof Error ? err.message : 'Unable to load savings goals.';
    } finally {
      if (seq === loadSeq) loading = false;
    }
  }

  onMount(() => {
    void loadGoals();
  });

  function openEdit(goal: SavingsGoal, triggerEl: HTMLElement) {
    editingGoal = goal;
    editTriggerEl = triggerEl;
  }

  function closeEdit() {
    editingGoal = null;
    editTriggerEl = null;
  }

  async function handleSaveGoal(patch: GoalPatch) {
    if (!editingGoal) return;
    const goalName = editingGoal.name;
    const updated = await rpcClient.updateGoal(editingGoal.id, patch);
    loadSeq++; // the save response is newest; invalidate any in-flight older fetch
    loading = false;
    summary = updated;
    statusMessage = `Updated ${goalName}.`;
    closeEdit();
  }
</script>

<section class="goals-page">
  <header class="page-header">
    <div>
      <h1>Goals</h1>
      <p class="page-sub">Savings targets, monthly contribution pace, and projected finish dates.</p>
    </div>

    {#if summary && summary.goals.length > 0}
      <div class="total-saved-box">
        <span class="total-saved-label">Total saved across goals</span>
        <Num r={summary.totalSaved} kind="money" {rpcClient} />
      </div>
    {/if}
  </header>

  <div
    class="status-region"
    class:loading-box={loading}
    class:status-region--visible={!loading && statusMessage.length > 0}
    role="status"
    aria-live="polite"
  >
    {#if loading}
      Loading savings goals…
    {:else if statusMessage}
      {statusMessage}
    {/if}
  </div>

  {#if !loading && loadError}
    <div class="error-box" role="alert">
      <p class="error-text">{loadError}</p>
      <button type="button" class="btn-retry" onclick={loadGoals}>
        Try again
      </button>
    </div>
  {:else if !loading && summary}
    {#if summary.goals.length === 0}
      <div class="empty-surreal">
        <p class="empty-kicker">✦ OPEN SKY // NO GOALS SET</p>
        <p>No savings targets are tracked yet. Import savings accounts to begin.</p>
      </div>
    {:else}
      <div class="goals-list">
        {#each summary.goals as goal (goal.id)}
          <GoalCard {goal} {rpcClient} onedit={openEdit} />
        {/each}
      </div>
    {/if}
  {/if}

  {#if editingGoal}
    <GoalEditSheet
      goal={editingGoal}
      {...(editTriggerEl ? { triggerEl: editTriggerEl } : {})}
      onclose={closeEdit}
      onsave={handleSaveGoal}
    />
  {/if}
</section>

<style>
  .goals-page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }

  .page-header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-3);
  }

  h1 {
    margin: 0;
    font-size: 1.5rem;
  }

  .page-sub {
    margin: var(--space-1) 0 0;
    color: var(--color-text-muted);
  }

  .total-saved-box {
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    padding: var(--space-2) var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .total-saved-label {
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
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

  .goals-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .empty-surreal {
    padding: var(--space-4);
    border-radius: var(--radius);
    background: var(--cp-header-surreal-bg);
    border: 1px solid var(--cp-border);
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
    color: var(--cp-text-secondary);
  }
</style>
