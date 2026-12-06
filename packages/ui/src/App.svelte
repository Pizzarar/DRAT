<script lang="ts">
  import './lib/styles/tokens.css';
  import Nav from './lib/components/Nav.svelte';
  import { navigate, syncHashOrRewrite, type RouteId } from './lib/router';
  import FirstRun from './routes/FirstRun.svelte';
  import Home from './routes/Home.svelte';
  import Spending from './routes/Spending.svelte';
  import Debts from './routes/Debts.svelte';
  import Goals from './routes/Goals.svelte';
  import Import from './routes/Import.svelte';

  interface Props {
    initialVaultCreated?: boolean;
    devMode?: boolean;
  }

  let { initialVaultCreated = false, devMode = import.meta.env.DEV }: Props = $props();

  const loadNumGallery = import.meta.env.DEV
    ? () => import('./lib/components/NumGallery.svelte')
    : null;

  // Vault-created state is kept in memory only for the mock; reloading restarts first-run.
  // Real vault persistence lands in UX-RPC-SWAP when Core storage is wired up.
  let vaultCreatedInSession = $state(false);
  const vaultReady = $derived(vaultCreatedInSession || initialVaultCreated);

  let route = $state<RouteId>('home');

  $effect(() => {
    if (typeof window === 'undefined') return;
    const sync = () => {
      route = syncHashOrRewrite(devMode);
    };
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  });

  function handleFirstRunComplete() {
    vaultCreatedInSession = true;
    route = 'home';
    navigate('home');
  }

  function handleSelectRoute(next: RouteId) {
    route = next;
  }
</script>

{#if !vaultReady}
  <FirstRun onComplete={handleFirstRunComplete} />
{:else}
  <div class="app-shell">
    <Nav current={route} onNavigate={handleSelectRoute} />
    <main class="app-main">
      {#if devMode && loadNumGallery && route === 'dev/num'}
        {#await loadNumGallery() then mod}
          {@const NumGallery = mod.default}
          <NumGallery />
        {/await}
      {:else if route === 'home'}
        <Home />
      {:else if route === 'spending'}
        <Spending />
      {:else if route === 'debts'}
        <Debts />
      {:else if route === 'goals'}
        <Goals />
      {:else if route === 'import'}
        <Import onDone={() => handleSelectRoute('home')} />
      {/if}
    </main>
  </div>
{/if}

<style>
  .app-shell {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }

  .app-main {
    flex: 1;
    width: 100%;
    max-width: 56rem;
    padding: var(--space-4);
    /* Reserve room for the mobile bottom tab bar (< 720px) */
    padding-bottom: calc(4.5rem + env(safe-area-inset-bottom, 0px));
  }

  @media (min-width: 720px) {
    .app-shell {
      flex-direction: row;
      align-items: flex-start;
    }

    .app-main {
      padding: var(--space-6);
    }
  }
</style>
