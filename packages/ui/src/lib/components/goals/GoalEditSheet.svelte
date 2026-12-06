<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { GoalPatch, SavingsGoal } from '../../rpc/types';
  import {
    centsToDollarInput,
    validateGoalForm,
    type GoalFormErrors,
  } from './validation';

  interface Props {
    goal: SavingsGoal;
    triggerEl?: HTMLElement;
    onclose: () => void;
    onsave: (patch: GoalPatch) => Promise<void>;
  }

  let { goal, triggerEl, onclose, onsave }: Props = $props();

  const uid = Math.random().toString(36).slice(2, 9);
  const headingId = `cp-goal-sheet-title-${uid}`;
  const targetInputId = `cp-goal-target-${uid}`;
  const targetErrId = `cp-goal-target-err-${uid}`;
  const dateInputId = `cp-goal-date-${uid}`;
  const dateErrId = `cp-goal-date-err-${uid}`;
  const monthlyInputId = `cp-goal-monthly-${uid}`;
  const monthlyErrId = `cp-goal-monthly-err-${uid}`;

  let dialogEl = $state<HTMLDivElement | null>(null);
  let targetInputEl = $state<HTMLInputElement | null>(null);
  let dateInputEl = $state<HTMLInputElement | null>(null);
  let monthlyInputEl = $state<HTMLInputElement | null>(null);

  // Initialize form inputs once per edit sheet mount from current goal values.
  // svelte-ignore state_referenced_locally
  let targetDollars = $state(centsToDollarInput(goal.target.value));
  // svelte-ignore state_referenced_locally
  let targetDate = $state(goal.targetDate.value);
  // svelte-ignore state_referenced_locally
  let monthlyDollars = $state(centsToDollarInput(goal.monthlyContribution.value));

  let errors = $state<GoalFormErrors>({});
  let saving = $state(false);
  let submitError = $state<string | null>(null);

  onMount(() => {
    targetInputEl?.focus();
  });

  function close() {
    if (saving) return;
    const returnTarget = triggerEl;
    onclose();
    returnTarget?.focus();
    void tick().then(() => {
      returnTarget?.focus();
    });
  }

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (saving) return;

    submitError = null;
    const result = validateGoalForm(
      { targetDollars, targetDate, monthlyDollars },
      {
        targetCents: goal.target.value,
        targetDate: goal.targetDate.value,
        monthlyCents: goal.monthlyContribution.value,
      },
    );

    if (!result.ok) {
      errors = result.errors;
      await tick();
      if (result.errors.target) {
        targetInputEl?.focus();
      } else if (result.errors.targetDate) {
        dateInputEl?.focus();
      } else if (result.errors.monthly) {
        monthlyInputEl?.focus();
      }
      return;
    }

    errors = {};
    if (Object.keys(result.patch).length === 0) {
      close();
      return;
    }
    saving = true;
    try {
      const returnTarget = triggerEl;
      await onsave(result.patch);
      returnTarget?.focus();
      void tick().then(() => {
        returnTarget?.focus();
      });
    } catch (err) {
      submitError = err instanceof Error ? err.message : 'Unable to update goal.';
      saving = false;
    }
  }

  function clearFieldError(field: keyof GoalFormErrors) {
    if (errors[field] !== undefined) {
      const next: GoalFormErrors = { ...errors };
      delete next[field];
      errors = next;
    }
    submitError = null;
  }

  function trapFocus(e: KeyboardEvent) {
    if (!dialogEl) return;
    const focusables = [
      ...dialogEl.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ];
    if (focusables.length === 0) {
      e.preventDefault();
      dialogEl.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement as HTMLElement | null;

    if (e.shiftKey) {
      if (!active || active === first || active === dialogEl || !dialogEl.contains(active)) {
        e.preventDefault();
        last?.focus();
      }
    } else if (active === last) {
      e.preventDefault();
      first?.focus();
    }
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === 'Tab') {
      trapFocus(e);
    }
  }

  function handleBackdropClick(e: MouseEvent) {
    if (e.target === e.currentTarget) {
      close();
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="sheet-backdrop"
  data-testid="goal-edit-backdrop"
  onclick={handleBackdropClick}
>
  <div
    bind:this={dialogEl}
    class="sheet-dialog"
    role="dialog"
    aria-modal="true"
    aria-labelledby={headingId}
    tabindex="-1"
  >
    <div class="sheet-handle" aria-hidden="true"></div>

    <header class="sheet-header">
      <div class="sheet-header-top">
        <span class="sheet-eyebrow">Edit goal</span>
        <button
          type="button"
          class="btn-close"
          aria-label="Close goal editor"
          disabled={saving}
          onclick={close}
        >
          Close
        </button>
      </div>
      <h2 id={headingId} class="sheet-title">{goal.name}</h2>
      <p class="sheet-sub">
        Adjust target amount, target date, or monthly contribution to recalculate projections.
      </p>
    </header>

    <form class="sheet-form" onsubmit={handleSubmit} novalidate>
      <div class="field">
        <label for={targetInputId}>Target amount ($)</label>
        <input
          bind:this={targetInputEl}
          id={targetInputId}
          type="text"
          inputmode="decimal"
          autocomplete="off"
          bind:value={targetDollars}
          disabled={saving}
          {...(errors.target
            ? { 'aria-describedby': targetErrId, 'aria-invalid': 'true' as const }
            : {})}
          oninput={() => clearFieldError('target')}
        />
        {#if errors.target}
          <p id={targetErrId} class="field-error" role="alert">{errors.target}</p>
        {/if}
      </div>

      <div class="field">
        <label for={dateInputId}>Target date</label>
        <input
          bind:this={dateInputEl}
          id={dateInputId}
          type="date"
          bind:value={targetDate}
          disabled={saving}
          {...(errors.targetDate
            ? { 'aria-describedby': dateErrId, 'aria-invalid': 'true' as const }
            : {})}
          oninput={() => clearFieldError('targetDate')}
        />
        {#if errors.targetDate}
          <p id={dateErrId} class="field-error" role="alert">{errors.targetDate}</p>
        {/if}
      </div>

      <div class="field">
        <label for={monthlyInputId}>Monthly contribution ($)</label>
        <input
          bind:this={monthlyInputEl}
          id={monthlyInputId}
          type="text"
          inputmode="decimal"
          autocomplete="off"
          bind:value={monthlyDollars}
          disabled={saving}
          {...(errors.monthly
            ? { 'aria-describedby': monthlyErrId, 'aria-invalid': 'true' as const }
            : {})}
          oninput={() => clearFieldError('monthly')}
        />
        {#if errors.monthly}
          <p id={monthlyErrId} class="field-error" role="alert">{errors.monthly}</p>
        {/if}
      </div>

      {#if submitError}
        <p class="submit-error" role="alert">{submitError}</p>
      {/if}

      <div class="form-actions">
        <button type="button" class="btn btn-secondary" disabled={saving} onclick={close}>
          Cancel
        </button>
        <button type="submit" class="btn btn-primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save goal'}
        </button>
      </div>
    </form>
  </div>
</div>

<style>
  .sheet-backdrop {
    position: fixed;
    inset: 0;
    z-index: 950;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    background: var(--cp-backdrop);
    padding: 0;
  }

  .sheet-dialog {
    position: relative;
    width: 100%;
    max-width: 100%;
    max-height: 88vh;
    overflow-y: auto;
    background: var(--cp-surface);
    color: var(--cp-text);
    border-radius: var(--cp-radius-lg) var(--cp-radius-lg) 0 0;
    border-top: 1px solid var(--cp-border);
    box-shadow: var(--cp-shadow-lg);
    outline: none;
  }

  .sheet-dialog::before {
    content: '';
    display: block;
    height: 3px;
    background: var(--cp-header-surreal-stripe);
  }

  .sheet-handle {
    width: 2.5rem;
    height: 0.25rem;
    border-radius: var(--cp-radius-pill);
    background: var(--cp-border);
    margin: 0.5rem auto 0;
  }

  @media (min-width: 720px) {
    .sheet-backdrop {
      align-items: center;
      padding: var(--cp-space-4);
    }

    .sheet-dialog {
      width: min(30rem, 100%);
      border-radius: var(--cp-radius-lg);
      border: 1px solid var(--cp-border);
    }

    .sheet-handle {
      display: none;
    }
  }

  .sheet-header {
    background: var(--cp-header-surreal-bg);
    padding: var(--cp-space-3) var(--cp-space-4) var(--cp-space-4);
    border-bottom: 1px solid var(--cp-border-subtle);
  }

  .sheet-header-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--cp-space-2);
  }

  .sheet-eyebrow {
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--cp-text-secondary);
  }

  .btn-close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: 0 var(--cp-space-3);
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--cp-text);
    background: var(--cp-surface);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-md);
    cursor: pointer;
  }

  .sheet-title {
    margin: var(--cp-space-2) 0 var(--cp-space-1);
    font-size: 1.125rem;
    font-weight: 700;
    overflow-wrap: anywhere;
  }

  .sheet-sub {
    margin: 0;
    font-size: 0.875rem;
    color: var(--cp-text-secondary);
  }

  .sheet-form {
    padding: var(--cp-space-4);
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-4);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-1);
  }

  .field label {
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--cp-text);
  }

  .field input {
    min-height: var(--cp-tap-min);
    width: 100%;
    padding: var(--cp-space-2) var(--cp-space-3);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-md);
    background: var(--cp-surface);
    color: var(--cp-text);
    font-size: 1rem;
    font-variant-numeric: tabular-nums;
  }

  .field input[aria-invalid='true'] {
    border-color: var(--color-danger);
  }

  .field-error,
  .submit-error {
    margin: 0;
    padding: var(--cp-space-2) var(--cp-space-3);
    border-radius: var(--cp-radius-md);
    background: var(--color-danger-bg);
    border: 1px solid var(--color-danger);
    color: var(--color-danger);
    font-size: 0.8125rem;
    font-weight: 500;
  }

  .form-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cp-space-2);
  }

  .btn {
    flex: 1 1 8rem;
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: var(--cp-space-2) var(--cp-space-3);
    border-radius: var(--cp-radius-md);
    font-weight: 600;
    font-size: 0.9375rem;
    cursor: pointer;
    border: 1px solid transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .btn:disabled,
  .btn-close:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .btn-primary {
    background: var(--color-accent);
    color: var(--color-accent-contrast);
    border-color: var(--color-accent);
  }

  .btn-secondary {
    background: var(--cp-surface);
    color: var(--cp-text);
    border-color: var(--cp-border);
  }
</style>
