<script lang="ts">
  import { tick } from 'svelte';
  import ImportStep from '../lib/components/ImportStep.svelte';
  import { rpc } from '../lib/rpc/client';

  interface Props {
    onComplete: () => void;
  }

  let { onComplete }: Props = $props();

  const MIN_PASSPHRASE_LEN = 8;
  const ERROR_ID = 'passphrase-validation-error';

  let step = $state<1 | 2 | 3>(1);
  let stepHeading = $state<HTMLHeadingElement | null>(null);

  // Step 1 state
  let passphrase = $state('');
  let confirmPassphrase = $state('');
  let showPassphrase = $state(false);
  let validationError = $state<string | null>(null);
  let creating = $state(false);

  // Step 2 state
  let recoveryKey = $state('');
  let savedKey = $state(false);
  let copyState = $state<'idle' | 'copied' | 'fallback'>('idle');

  const keyGroups = $derived.by(() => {
    if (!recoveryKey) return [];
    const pairs = recoveryKey.match(/[A-Z0-9]+-\d+/g);
    if (pairs && pairs.join('-') === recoveryKey) {
      return pairs;
    }
    return recoveryKey.split('-');
  });

  async function advanceToStep(next: 2 | 3) {
    step = next;
    await tick();
    stepHeading?.focus();
  }

  async function submitPassphrase(event: SubmitEvent) {
    event.preventDefault();
    if (passphrase.length < MIN_PASSPHRASE_LEN) {
      validationError = `Passphrase must be at least ${MIN_PASSPHRASE_LEN} characters.`;
      return;
    }
    if (passphrase !== confirmPassphrase) {
      validationError = 'Passphrases do not match.';
      return;
    }

    validationError = null;
    creating = true;
    try {
      const res = await rpc.createVault(passphrase);
      passphrase = '';
      confirmPassphrase = '';
      showPassphrase = false;
      recoveryKey = res.recoveryKey;
      await advanceToStep(2);
    } catch (err) {
      validationError = err instanceof Error ? err.message : 'Unable to create vault.';
    } finally {
      creating = false;
    }
  }

  async function copyRecoveryKey() {
    if (!recoveryKey) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(recoveryKey);
        copyState = 'copied';
        return;
      }
    } catch {
      // Fall through to execCommand fallback
    }

    try {
      const ta = document.createElement('textarea');
      ta.value = recoveryKey;
      ta.setAttribute('readonly', 'true');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const copied = typeof document.execCommand === 'function' && document.execCommand('copy');
      document.body.removeChild(ta);
      copyState = copied ? 'copied' : 'fallback';
    } catch {
      copyState = 'fallback';
    }
  }

  async function continueFromRecovery() {
    if (!savedKey) return;
    await advanceToStep(3);
  }
</script>

<main class="first-run">
  <div class="welcome-card">
    <header class="welcome-header">
      <p class="surreal-kicker">✦ CLEARPATH // PERSONAL LEDGER DESK ✦</p>
      <h1>Set up your local ledger</h1>
      <p class="welcome-sub">
        Calculator, not advice—every number keeps its paper trail. Quiet skies ahead.
      </p>
      <p class="step-pill" aria-live="polite">Step {step} of 3</p>
    </header>

    {#if step === 1}
      <form class="step-body" onsubmit={submitPassphrase} novalidate>
        <h2 class="step-heading" tabindex="-1" bind:this={stepHeading}>Create a passphrase</h2>
        <p class="calm-notice">
          Local preview mode: this step is an in-memory mock until Core storage lands—no real encryption is performed yet.
        </p>

        <div class="field">
          <label for="vault-passphrase">Passphrase (at least {MIN_PASSPHRASE_LEN} characters)</label>
          <input
            id="vault-passphrase"
            type={showPassphrase ? 'text' : 'password'}
            autocomplete="new-password"
            bind:value={passphrase}
            {...(validationError
              ? { 'aria-describedby': ERROR_ID, 'aria-invalid': 'true' as const }
              : {})}
            oninput={() => (validationError = null)}
          />
        </div>

        <div class="field">
          <label for="vault-passphrase-confirm">Confirm passphrase</label>
          <input
            id="vault-passphrase-confirm"
            type={showPassphrase ? 'text' : 'password'}
            autocomplete="new-password"
            bind:value={confirmPassphrase}
            {...(validationError
              ? { 'aria-describedby': ERROR_ID, 'aria-invalid': 'true' as const }
              : {})}
            oninput={() => (validationError = null)}
          />
        </div>

        <div class="toggle-row">
          <button
            type="button"
            class="btn btn-ghost"
            aria-pressed={showPassphrase}
            onclick={() => (showPassphrase = !showPassphrase)}
          >
            {showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
          </button>
        </div>

        {#if validationError}
          <p id={ERROR_ID} class="validation-error" role="alert">{validationError}</p>
        {/if}

        <button type="submit" class="btn btn-primary" disabled={creating}>
          {creating ? 'Creating...' : 'Create passphrase'}
        </button>
      </form>
    {:else if step === 2}
      <section class="step-body" aria-labelledby="recovery-heading">
        <h2 id="recovery-heading" class="step-heading" tabindex="-1" bind:this={stepHeading}>
          Save your recovery key
        </h2>
        <p class="calm-notice">
          Keep this key somewhere safe offline. In the full app, it unlocks your vault if you forget your passphrase.
        </p>

        <div class="key-box" data-testid="recovery-key" aria-label="Recovery key {recoveryKey}">
          {#each keyGroups as group, idx (idx)}
            <code class="key-group">{group}</code>
          {/each}
        </div>

        <div class="key-actions">
          <button type="button" class="btn btn-ghost" onclick={copyRecoveryKey}>
            {#if copyState === 'copied'}
              Copied recovery key
            {:else if copyState === 'fallback'}
              Select key above to copy
            {:else}
              Copy recovery key
            {/if}
          </button>
        </div>

        <label class="checkbox-row">
          <input type="checkbox" bind:checked={savedKey} />
          <span>I saved it somewhere safe</span>
        </label>

        <button
          type="button"
          class="btn btn-primary"
          disabled={!savedKey}
          onclick={continueFromRecovery}
        >
          Continue
        </button>
      </section>
    {:else}
      <section class="step-body" aria-labelledby="import-heading">
        <h2 id="import-heading" class="step-heading" tabindex="-1" bind:this={stepHeading}>
          Import statements
        </h2>
        <ImportStep
          allowSampleSkip={true}
          continueLabel="Continue to Home"
          onContinue={onComplete}
        />
      </section>
    {/if}
  </div>
</main>

<style>
  .first-run {
    min-height: 100vh;
    padding: var(--space-4);
    display: flex;
    align-items: flex-start;
    justify-content: center;
  }

  .welcome-card {
    width: 100%;
    max-width: 32rem;
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    padding: var(--space-5);
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .welcome-header {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    border-bottom: 1px solid var(--color-border);
    padding-bottom: var(--space-4);
  }

  .surreal-kicker {
    margin: 0;
    font-family: var(--font-mono);
    font-size: 0.75rem;
    letter-spacing: 0.06em;
    color: var(--color-accent);
  }

  h1 {
    margin: 0;
    font-size: 1.5rem;
    line-height: 1.25;
  }

  h2 {
    margin: 0;
    font-size: 1.125rem;
  }

  .step-heading:focus {
    outline: none;
  }

  .step-heading:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
    border-radius: var(--radius);
  }

  .welcome-sub {
    margin: 0;
    color: var(--color-text-muted);
    font-size: 0.9375rem;
  }

  .step-pill {
    margin: var(--space-1) 0 0;
    align-self: flex-start;
    font-size: 0.8125rem;
    font-weight: 600;
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius);
    background: var(--color-surface-muted);
    color: var(--color-text-muted);
  }

  .step-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .calm-notice {
    margin: 0;
    padding: var(--space-3);
    border-radius: var(--radius);
    background: var(--color-surface-muted);
    border-left: 3px solid var(--color-accent);
    color: var(--color-text-muted);
    font-size: 0.875rem;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .field label {
    font-size: 0.875rem;
    font-weight: 600;
  }

  .field input {
    min-height: var(--tap-min);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    background: var(--color-surface);
    font-size: 1rem;
  }

  .field input[aria-invalid='true'] {
    border-color: var(--color-danger);
  }

  .toggle-row,
  .key-actions {
    display: flex;
  }

  .validation-error {
    margin: 0;
    padding: var(--space-3);
    border-radius: var(--radius);
    background: var(--color-danger-bg);
    border: 1px solid var(--color-danger);
    color: var(--color-danger);
    font-size: 0.875rem;
  }

  .key-box {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2);
    padding: var(--space-3);
    border-radius: var(--radius);
    background: var(--color-surface-muted);
    border: 1px solid var(--color-border);
  }

  .key-group {
    font-family: var(--font-mono);
    font-size: 0.9375rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    padding: var(--space-2);
    border-radius: var(--radius);
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    text-align: center;
  }

  .checkbox-row {
    min-height: var(--tap-min);
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius);
    border: 1px solid var(--color-border);
    cursor: pointer;
    font-weight: 500;
  }

  .checkbox-row input {
    width: 1.25rem;
    height: 1.25rem;
    margin: 0;
    accent-color: var(--color-accent);
  }

  .btn {
    min-height: var(--tap-min);
    min-width: var(--tap-min);
    padding: var(--space-2) var(--space-4);
    border-radius: var(--radius);
    font-weight: 600;
    font-size: 0.9375rem;
    cursor: pointer;
    border: 1px solid transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .btn-primary {
    background: var(--color-accent);
    color: var(--color-accent-contrast);
    border-color: var(--color-accent);
  }

  .btn-ghost {
    background: var(--color-surface-muted);
    color: var(--color-text);
    border-color: var(--color-border);
  }

  @media (min-width: 720px) {
    .first-run {
      padding: var(--space-6);
      align-items: center;
    }
  }
</style>
