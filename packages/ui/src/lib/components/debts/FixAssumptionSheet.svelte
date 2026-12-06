<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { rpc, type RpcClient } from '../../rpc/client';
  import {
    isValidIsoCalendarDate,
    type AssumptionEditSpec,
  } from './assumptionTarget';

  interface Props {
    spec: AssumptionEditSpec;
    rpcClient?: Pick<RpcClient, 'setCardFact' | 'setExtraBudgetFact'>;
    returnFocusEl?: HTMLElement | null;
    fallbackFocusEl?: HTMLElement | null;
    onclose: () => void;
    onsaved: (confirmation: string) => Promise<void> | void;
  }

  let {
    spec,
    rpcClient = rpc,
    returnFocusEl = null,
    fallbackFocusEl = null,
    onclose,
    onsaved,
  }: Props = $props();

  const uid = Math.random().toString(36).slice(2, 9);
  const headingId = `fix-sheet-heading-${uid}`;
  const inputId = `fix-sheet-input-${uid}`;
  const helperId = `fix-sheet-helper-${uid}`;
  const errorId = `fix-sheet-error-${uid}`;
  const cardSelectId = `fix-sheet-card-${uid}`;
  const fieldSelectId = `fix-sheet-field-${uid}`;

  // Initialize local form draft once on sheet mount.
  // svelte-ignore state_referenced_locally
  let rawValue = $state(spec.kind === 'card-custom' ? '' : spec.initialValue);
  // svelte-ignore state_referenced_locally
  let selectedCardId = $state(
    spec.kind === 'card-custom' ? (spec.cards[0]?.id ?? '') : '',
  );
  let selectedField = $state<'apr' | 'min' | 'promo'>('apr');
  let errorMsg = $state<string | null>(null);
  let saving = $state(false);

  let dialogEl = $state<HTMLDivElement | null>(null);
  let inputEl = $state<HTMLInputElement | null>(null);

  onMount(() => {
    inputEl?.focus();
  });

  function restoreFocus() {
    const pick = () => {
      if (returnFocusEl && returnFocusEl.isConnected) return returnFocusEl;
      if (fallbackFocusEl && fallbackFocusEl.isConnected) return fallbackFocusEl;
      return null;
    };
    pick()?.focus();
    void tick().then(() => {
      pick()?.focus();
    });
  }

  function handleClose() {
    if (saving) return;
    onclose();
    restoreFocus();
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
      handleClose();
      return;
    }
    if (e.key === 'Tab') {
      trapFocus(e);
    }
  }

  function handleBackdropClick(e: MouseEvent) {
    if (e.target === e.currentTarget) {
      handleClose();
    }
  }

  function parseDollarsToCents(text: string, allowZero: boolean): number | null {
    const trimmed = text.trim();
    if (trimmed === '') return null;
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return null;
    if (allowZero ? n < 0 : n <= 0) return null;
    if (n > 10_000_000) return null;
    return Math.round(n * 100);
  }

  function parsePercentToBps(text: string): number | null {
    const trimmed = text.trim();
    if (trimmed === '') return null;
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n < 0 || n > 100) return null;
    return Math.round(n * 100);
  }

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (saving) return;
    errorMsg = null;

    try {
      if (spec.kind === 'card-apr') {
        const bps = parsePercentToBps(rawValue);
        if (bps === null) {
          errorMsg = 'Enter an APR between 0% and 100%, such as 18.99.';
          return;
        }
        saving = true;
        await rpcClient.setCardFact(spec.cardId, { aprBps: bps });
        await onsaved(`Saved ${spec.cardName} APR (${(bps / 100).toFixed(2)}%).`);
      } else if (spec.kind === 'card-min') {
        const cents = parseDollarsToCents(rawValue, false);
        if (cents === null) {
          errorMsg = 'Enter a minimum payment greater than $0.00.';
          return;
        }
        saving = true;
        await rpcClient.setCardFact(spec.cardId, { minPaymentCents: cents });
        await onsaved(
          `Saved ${spec.cardName} minimum payment ($${(cents / 100).toFixed(2)}).`,
        );
      } else if (spec.kind === 'card-promo-end') {
        const trimmed = rawValue.trim();
        if (!isValidIsoCalendarDate(trimmed)) {
          errorMsg = 'Enter a valid date in YYYY-MM-DD format.';
          return;
        }
        saving = true;
        await rpcClient.setCardFact(spec.cardId, { promoEndsOn: trimmed });
        await onsaved(`Saved ${spec.cardName} promo end date (${trimmed}).`);
      } else if (spec.kind === 'extra-budget') {
        const cents = parseDollarsToCents(rawValue, true);
        if (cents === null) {
          errorMsg = 'Enter a dollar amount of $0.00 or more.';
          return;
        }
        saving = true;
        await rpcClient.setExtraBudgetFact(cents);
        await onsaved(
          `Saved monthly extra payment ($${(cents / 100).toFixed(2)}).`,
        );
      } else {
        const card = spec.cards.find((c) => c.id === selectedCardId);
        if (!card) {
          errorMsg = 'Choose a card to update.';
          return;
        }
        if (selectedField === 'apr') {
          const bps = parsePercentToBps(rawValue);
          if (bps === null) {
            errorMsg = 'Enter an APR between 0% and 100%, such as 18.99.';
            return;
          }
          saving = true;
          await rpcClient.setCardFact(card.id, { aprBps: bps });
          await onsaved(`Saved ${card.name} APR (${(bps / 100).toFixed(2)}%).`);
        } else if (selectedField === 'min') {
          const cents = parseDollarsToCents(rawValue, false);
          if (cents === null) {
            errorMsg = 'Enter a minimum payment greater than $0.00.';
            return;
          }
          saving = true;
          await rpcClient.setCardFact(card.id, { minPaymentCents: cents });
          await onsaved(
            `Saved ${card.name} minimum payment ($${(cents / 100).toFixed(2)}).`,
          );
        } else {
          const trimmed = rawValue.trim();
          if (!isValidIsoCalendarDate(trimmed)) {
            errorMsg = 'Enter a valid date in YYYY-MM-DD format.';
            return;
          }
          saving = true;
          await rpcClient.setCardFact(card.id, { promoEndsOn: trimmed });
          await onsaved(`Saved ${card.name} promo end date (${trimmed}).`);
        }
      }
      saving = false;
      onclose();
      restoreFocus();
    } catch (err) {
      saving = false;
      errorMsg = err instanceof Error ? err.message : 'Could not save value.';
    }
  }

  let inputType = $derived.by(() => {
    if (spec.kind === 'card-promo-end') return 'date' as const;
    if (spec.kind === 'card-custom' && selectedField === 'promo') return 'date' as const;
    return 'number' as const;
  });

  let computedLabel = $derived.by(() => {
    if (spec.kind !== 'card-custom') return spec.inputLabel;
    if (selectedField === 'apr') return 'Annual percentage rate (%)';
    if (selectedField === 'min') return 'Minimum monthly payment ($)';
    return 'Promo end date';
  });

  let computedHelper = $derived.by(() => {
    if (spec.kind !== 'card-custom') return spec.helperText;
    if (selectedField === 'apr') return 'Enter the statement APR as a percentage, such as 18.99.';
    if (selectedField === 'min') return 'Enter the statement minimum payment in dollars.';
    return 'Enter the promo expiration date (YYYY-MM-DD).';
  });

  let describedBy = $derived(errorMsg ? `${helperId} ${errorId}` : helperId);
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="fix-backdrop"
  data-testid="fix-assumption-backdrop"
  onclick={handleBackdropClick}
>
  <div
    bind:this={dialogEl}
    class="fix-sheet"
    role="dialog"
    aria-modal="true"
    aria-labelledby={headingId}
    tabindex="-1"
  >
    <div class="fix-handle" aria-hidden="true"></div>

    <header class="fix-header">
      <div>
        <div class="fix-eyebrow">Replace assumption</div>
        <h2 id={headingId} class="fix-title">{spec.title}</h2>
      </div>
      <button
        type="button"
        class="btn-close"
        disabled={saving}
        onclick={handleClose}
      >
        Cancel
      </button>
    </header>

    <form class="fix-form" novalidate onsubmit={handleSubmit}>
      {#if spec.kind === 'card-custom'}
        <div class="field-group">
          <label for={cardSelectId} class="field-label">Card</label>
          <select id={cardSelectId} class="field-input" bind:value={selectedCardId}>
            {#each spec.cards as c (c.id)}
              <option value={c.id}>{c.name}</option>
            {/each}
          </select>
        </div>

        <div class="field-group">
          <label for={fieldSelectId} class="field-label">Fact to update</label>
          <select id={fieldSelectId} class="field-input" bind:value={selectedField}>
            <option value="apr">APR (%)</option>
            <option value="min">Minimum payment ($)</option>
            <option value="promo">Promo end date</option>
          </select>
        </div>
      {/if}

      <div class="field-group">
        <label for={inputId} class="field-label">{computedLabel}</label>
        <input
          bind:this={inputEl}
          id={inputId}
          class="field-input"
          type={inputType}
          {...(inputType === 'number'
            ? { step: '0.01', min: '0', inputmode: 'decimal' as const }
            : {})}
          aria-describedby={describedBy}
          {...(errorMsg ? { 'aria-invalid': 'true' as const } : {})}
          value={rawValue}
          oninput={(e) => {
            rawValue = (e.currentTarget as HTMLInputElement).value;
            if (errorMsg) errorMsg = null;
          }}
        />
        <p id={helperId} class="field-helper">{computedHelper}</p>
      </div>

      {#if errorMsg}
        <p id={errorId} class="field-error" role="alert">{errorMsg}</p>
      {/if}

      <div class="fix-actions">
        <button type="button" class="btn btn-secondary" disabled={saving} onclick={handleClose}>
          Cancel
        </button>
        <button type="submit" class="btn btn-primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save real value'}
        </button>
      </div>
    </form>
  </div>
</div>

<style>
  .fix-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1050;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    background: var(--cp-backdrop);
    padding: 0;
  }

  .fix-sheet {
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

  .fix-handle {
    width: 2.5rem;
    height: 0.25rem;
    border-radius: var(--cp-radius-pill);
    background: var(--cp-border);
    margin: 0.5rem auto 0;
  }

  @media (min-width: 720px) {
    .fix-backdrop {
      align-items: center;
      padding: var(--cp-space-4);
    }

    .fix-sheet {
      width: min(28rem, 100%);
      border-radius: var(--cp-radius-lg);
      border: 1px solid var(--cp-border);
    }

    .fix-handle {
      display: none;
    }
  }

  .fix-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--cp-space-3);
    padding: var(--cp-space-4);
    border-bottom: 1px solid var(--cp-border-subtle);
  }

  .fix-eyebrow {
    font-size: 0.75rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--cp-text-secondary);
  }

  .fix-title {
    margin: var(--cp-space-1) 0 0;
    font-size: 1.125rem;
    font-weight: 700;
    line-height: 1.3;
  }

  .btn-close {
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: 0 var(--cp-space-3);
    background: var(--cp-surface-subtle);
    color: var(--cp-text);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-md);
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
  }

  .fix-form {
    padding: var(--cp-space-4);
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-4);
  }

  .field-group {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-1);
  }

  .field-label {
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--cp-text);
  }

  .field-input {
    min-height: var(--cp-tap-min);
    width: 100%;
    padding: var(--cp-space-2) var(--cp-space-3);
    background: var(--cp-surface);
    color: var(--cp-text);
    border: 1px solid var(--cp-border-interactive);
    border-radius: var(--cp-radius-md);
    font-size: 1rem;
    font-variant-numeric: tabular-nums;
  }

  .field-input[aria-invalid='true'] {
    border-color: var(--color-danger);
  }

  .field-helper {
    margin: 0;
    font-size: 0.8125rem;
    color: var(--cp-text-muted);
  }

  .field-error {
    margin: 0;
    padding: var(--cp-space-2) var(--cp-space-3);
    border-radius: var(--cp-radius-md);
    background: var(--color-danger-bg);
    color: var(--color-danger);
    border: 1px solid var(--color-danger);
    font-size: 0.875rem;
    font-weight: 500;
  }

  .fix-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cp-space-2);
    justify-content: flex-end;
  }

  .btn {
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: var(--cp-space-2) var(--cp-space-4);
    border-radius: var(--cp-radius-md);
    font-size: 0.9375rem;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid transparent;
    flex: 1 1 auto;
  }

  @media (min-width: 480px) {
    .btn {
      flex: 0 0 auto;
    }
  }

  .btn:disabled,
  .btn-close:disabled {
    opacity: 0.6;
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
