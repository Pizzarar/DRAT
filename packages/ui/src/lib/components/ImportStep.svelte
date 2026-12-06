<script lang="ts">
  import { rpc } from '../rpc/client';
  import type { ImportFileRef, ImportResult } from '../rpc/types';

  interface Props {
    allowSampleSkip?: boolean;
    continueLabel?: string;
    onContinue?: () => void;
  }

  let {
    allowSampleSkip = false,
    continueLabel = 'Continue to Home',
    onContinue,
  }: Props = $props();

  const inputId = `statement-files-${Math.random().toString(36).slice(2, 8)}`;

  let busy = $state(false);
  let errorMsg = $state<string | null>(null);
  let result = $state<ImportResult | null>(null);
  let sourceKind = $state<'files' | 'sample' | null>(null);

  function handleFileClick(event: MouseEvent) {
    if (busy) {
      event.preventDefault();
    }
  }

  async function handleFileChange(event: Event) {
    if (busy) return;
    const input = event.currentTarget as HTMLInputElement;
    const picked = input.files ? Array.from(input.files) : [];
    if (picked.length === 0) return;

    busy = true;
    errorMsg = null;
    try {
      result = await rpc.importStatements(picked);
      sourceKind = 'files';
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Could not import selected files.';
    } finally {
      busy = false;
      input.value = '';
    }
  }

  async function handleSampleSkip() {
    if (busy) return;
    busy = true;
    errorMsg = null;
    try {
      const [accounts, cards] = await Promise.all([rpc.getAccounts(), rpc.getCards()]);
      const sampleRefs: ImportFileRef[] = [
        ...accounts.map((a) => ({ name: `${a.id}-fixture-statement.csv` })),
        ...cards.filter((c) => c.balance.value > 0).map((c) => ({ name: `${c.id}-fixture-statement.pdf` })),
      ];
      const filesToImport = sampleRefs.length > 0 ? sampleRefs : [{ name: 'sample-fixture.csv' }];
      result = await rpc.importStatements(filesToImport);
      sourceKind = 'sample';
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Could not load sample statements.';
    } finally {
      busy = false;
    }
  }
</script>

<div class="import-step">
  <p class="import-copy">
    Pick one or more CSV or PDF bank and card statements from your device. Everything stays local.
  </p>

  <div class="import-actions">
    <div class="file-picker">
      <!-- Keep input enabled while busy (using aria-disabled + handler guards) so focus is not lost -->
      <input
        id={inputId}
        class="file-input"
        type="file"
        multiple
        {...(busy ? { 'aria-disabled': 'true' as const } : {})}
        onclick={handleFileClick}
        onchange={handleFileChange}
      />
      <label for={inputId} class="btn btn-secondary file-label" class:is-disabled={busy}>
        Choose statement files
      </label>
    </div>

    {#if allowSampleSkip}
      <button
        type="button"
        class="btn btn-ghost"
        disabled={busy}
        onclick={handleSampleSkip}
      >
        Skip, use sample data
      </button>
    {/if}
  </div>

  {#if errorMsg}
    <p class="error-banner" role="alert">{errorMsg}</p>
  {/if}

  <div class="import-status" role="status" aria-live="polite">
    {#if result}
      <section class="summary-card" aria-label="Import summary">
        <h3 class="summary-title">
          {sourceKind === 'sample' ? 'Sample statements loaded' : 'Import complete'}
        </h3>
        <dl class="summary-grid">
          <div class="summary-stat">
            <dt>Files</dt>
            <dd>{result.files}</dd>
          </div>
          <div class="summary-stat">
            <dt>Accounts</dt>
            <dd>{result.accounts}</dd>
          </div>
          <div class="summary-stat">
            <dt>Transactions</dt>
            <dd>{result.transactions}</dd>
          </div>
        </dl>
        {#if result.newQueueCards.length > 0}
          <p class="summary-note">
            Added {result.newQueueCards.length} review item{result.newQueueCards.length === 1 ? '' : 's'} to your Home queue.
          </p>
        {/if}

        {#if onContinue}
          <button type="button" class="btn btn-primary summary-continue" onclick={onContinue}>
            {continueLabel}
          </button>
        {/if}
      </section>
    {/if}
  </div>
</div>

<style>
  .import-step {
    display: flex;
    flex-direction: column;
  }

  .import-copy {
    margin: 0 0 var(--space-4);
    color: var(--color-text-muted);
  }

  .import-actions {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .file-picker {
    position: relative;
    display: flex;
  }

  .file-input {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .btn {
    min-height: var(--tap-min);
    min-width: var(--tap-min);
    padding: var(--space-2) var(--space-4);
    border-radius: var(--radius);
    font-weight: 600;
    font-size: 0.9375rem;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    border: 1px solid transparent;
  }

  .btn:disabled,
  .is-disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .btn-primary {
    background: var(--color-accent);
    color: var(--color-accent-contrast);
    border-color: var(--color-accent);
  }

  .btn-secondary {
    background: var(--color-surface);
    color: var(--color-text);
    border-color: var(--color-accent);
    width: 100%;
  }

  .btn-ghost {
    background: var(--color-surface-muted);
    color: var(--color-text);
    border-color: var(--color-border);
  }

  .file-picker:focus-within .file-label {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }

  .error-banner {
    margin: var(--space-4) 0 0;
    padding: var(--space-3);
    border-radius: var(--radius);
    background: var(--color-danger-bg);
    color: var(--color-danger);
    border: 1px solid var(--color-danger);
    font-size: 0.875rem;
  }

  .import-status {
    min-height: 0;
  }

  .summary-card {
    margin-top: var(--space-4);
    padding: var(--space-4);
    border-radius: var(--radius);
    background: var(--color-surface-muted);
    border: 1px solid var(--color-border);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .summary-title {
    margin: 0;
    font-size: 1rem;
  }

  .summary-grid {
    margin: 0;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--space-2);
  }

  .summary-stat {
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    padding: var(--space-2) var(--space-3);
  }

  .summary-stat dt {
    font-size: 0.75rem;
    color: var(--color-text-muted);
  }

  .summary-stat dd {
    margin: var(--space-1) 0 0;
    font-size: 1.125rem;
    font-weight: 700;
    font-family: var(--font-mono);
  }

  .summary-note {
    margin: 0;
    font-size: 0.875rem;
    color: var(--color-text-muted);
  }

  .summary-continue {
    width: 100%;
  }

  @media (min-width: 720px) {
    .import-actions {
      flex-direction: row;
      align-items: center;
    }

    .btn-secondary,
    .summary-continue {
      width: auto;
    }
  }
</style>
