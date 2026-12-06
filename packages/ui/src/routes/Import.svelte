<script lang="ts">
  import ImportStep from '../lib/components/ImportStep.svelte';
  import { navigate } from '../lib/router';

  interface Props {
    onDone?: () => void;
  }

  let { onDone }: Props = $props();

  function handleDone() {
    navigate('home');
    onDone?.();
  }
</script>

<section class="route-page">
  <header class="route-header">
    <h1>Import statements</h1>
    <p>Add bank or card statements at any time to refresh balances and transactions.</p>
  </header>

  <div class="route-panel">
    <ImportStep
      allowSampleSkip={false}
      continueLabel="Back to Home"
      onContinue={handleDone}
    />
  </div>
</section>

<style>
  .route-page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .route-header {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  h1 {
    margin: 0;
    font-size: 1.5rem;
  }

  p {
    margin: 0;
    color: var(--color-text-muted);
  }

  .route-panel {
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    padding: var(--space-4);
    max-width: 36rem;
  }
</style>
