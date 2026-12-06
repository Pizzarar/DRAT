<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { Transaction } from '../../rpc/types';
  import { formatIsoDate, formatScalar } from '../format';
  import { getCategoryLabel, type CategoryOption } from './categories';

  interface Props {
    txn: Transaction;
    options: ReadonlyArray<CategoryOption>;
    triggerEl?: HTMLElement;
    onclose: () => void;
    onsave: (choice: { categoryId: string; applyRule: boolean }) => Promise<void>;
  }

  let { txn, options, triggerEl, onclose, onsave }: Props = $props();

  const uid = Math.random().toString(36).slice(2, 9);
  const headingId = `cp-cat-sheet-title-${uid}`;
  const selectId = `cp-cat-select-${uid}`;
  const errorId = `cp-cat-error-${uid}`;

  let dialogEl = $state<HTMLDivElement | null>(null);
  let selectEl = $state<HTMLSelectElement | null>(null);
  let selectedCategory = $state('');
  let saving = $state(false);
  let saveError = $state<string | null>(null);

  const displayAmount = $derived(formatScalar(-txn.amountCents, 'money'));
  const currentLabel = $derived(getCategoryLabel(txn.categoryId));

  onMount(() => {
    selectEl?.focus();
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

  async function submitChoice(applyRule: boolean) {
    if (!selectedCategory || saving) return;
    saving = true;
    saveError = null;
    try {
      const returnTarget = triggerEl;
      await onsave({ categoryId: selectedCategory, applyRule });
      returnTarget?.focus();
      void tick().then(() => {
        returnTarget?.focus();
      });
    } catch (err) {
      saveError = err instanceof Error ? err.message : 'Unable to save category change.';
      saving = false;
    }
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
  data-testid="category-sheet-backdrop"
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
        <span class="sheet-eyebrow">Categorize transaction</span>
        <button
          type="button"
          class="btn-close"
          aria-label="Close category sheet"
          disabled={saving}
          onclick={close}
        >
          Close
        </button>
      </div>
      <h2 id={headingId} class="sheet-title">{txn.merchant}</h2>
      <p class="sheet-meta">
        <span>{formatIsoDate(txn.date)}</span>
        <span aria-hidden="true">·</span>
        <span class="sheet-amount">{displayAmount}</span>
        <span aria-hidden="true">·</span>
        <span>Currently: {currentLabel}</span>
      </p>
    </header>

    <div class="sheet-body">
      <div class="field">
        <label for={selectId}>Category</label>
        <select
          bind:this={selectEl}
          id={selectId}
          bind:value={selectedCategory}
          disabled={saving}
          {...(saveError ? { 'aria-describedby': errorId } : {})}
          onchange={() => {
            saveError = null;
          }}
        >
          <option value="">Choose a category…</option>
          {#each options as opt (opt.id)}
            <option value={opt.id}>{opt.label}</option>
          {/each}
        </select>
      </div>

      {#if selectedCategory}
        <section class="rule-prompt" aria-label="Merchant rule choice">
          <h3 class="rule-heading">Always for {txn.merchant}?</h3>
          <p class="rule-note">
            Apply {getCategoryLabel(selectedCategory)} to this charge only, or to every charge from {txn.merchant}.
          </p>
          <div class="rule-actions">
            <button
              type="button"
              class="btn btn-secondary"
              disabled={saving}
              onclick={() => submitChoice(false)}
            >
              Just this one
            </button>
            <button
              type="button"
              class="btn btn-primary"
              disabled={saving}
              onclick={() => submitChoice(true)}
            >
              Always for {txn.merchant}
            </button>
          </div>
        </section>
      {/if}

      {#if saveError}
        <p id={errorId} class="error-banner" role="alert">{saveError}</p>
      {/if}
    </div>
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

  .sheet-meta {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--cp-space-2);
    font-size: 0.875rem;
    color: var(--cp-text-secondary);
  }

  .sheet-amount {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--cp-text);
  }

  .sheet-body {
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

  .field select {
    min-height: var(--cp-tap-min);
    width: 100%;
    padding: var(--cp-space-2) var(--cp-space-3);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-md);
    background: var(--cp-surface);
    color: var(--cp-text);
    font-size: 1rem;
  }

  .rule-prompt {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-3);
    padding: var(--cp-space-3);
    border-radius: var(--cp-radius-md);
    background: var(--cp-surface-subtle);
    border: 1px solid var(--cp-border-subtle);
  }

  .rule-heading {
    margin: 0;
    font-size: 1rem;
    font-weight: 700;
    overflow-wrap: anywhere;
  }

  .rule-note {
    margin: 0;
    font-size: 0.875rem;
    color: var(--cp-text-secondary);
    overflow-wrap: anywhere;
  }

  .rule-actions {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-2);
  }

  .btn {
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    width: 100%;
    padding: var(--cp-space-2) var(--cp-space-3);
    border-radius: var(--cp-radius-md);
    font-weight: 600;
    font-size: 0.9375rem;
    cursor: pointer;
    border: 1px solid transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    overflow-wrap: anywhere;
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

  .error-banner {
    margin: 0;
    padding: var(--cp-space-3);
    border-radius: var(--cp-radius-md);
    background: var(--color-danger-bg);
    border: 1px solid var(--color-danger);
    color: var(--color-danger);
    font-size: 0.875rem;
  }
</style>
