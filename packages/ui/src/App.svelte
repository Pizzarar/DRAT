<script lang="ts">
  import './lib/styles/tokens.css';
  import Nav from './lib/components/Nav.svelte';
  import NumGallery from './lib/components/NumGallery.svelte';
  import { navigate, parseHash, type RouteId } from './lib/router';
  import FirstRun from './routes/FirstRun.svelte';
  import Home from './routes/Home.svelte';
  import Spending from './routes/Spending.svelte';
  import Debts from './routes/Debts.svelte';
  import Goals from './routes/Goals.svelte';
  import Import from './routes/Import.svelte';

  interface Props {
    initialVaultCreated?: boolean;
  }

  let { initialVaultCreated = false }: Props = $props();

  // Vault-created state is kept in memory only for the mock; reloading restarts first-run.
  // Real vault persistence lands in UX-RPC-SWAP when Core storage is wired up.
  let vaultCreatedInSession = $state(false);
  const vaultReady = $derived(vaultCreatedInSession || initialVaultCreated);

  let route = $state<RouteId>(
    typeof window !== 'undefined' ? parseHash(window.location.hash) : 'home',
  );

  $effect(() => {
    if (typeof window === 'undefined') return;
    const onHashChange = () => {
      route = parseHash(window.location.hash);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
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

{#if route === 'dev/num'}
  <main class="dev-shell">
    <NumGallery />
  </main>
{:else if !vaultReady}
  <FirstRun onComplete={handleFirstRunComplete} />
{:else}
  <div class="app-shell">
    <Nav current={route} onNavigate={handleSelectRoute} />
    <main class="app-main">
      {#if route === 'home'}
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

  .dev-shell {
    padding: var(--space-4);
    max-width: 56rem;
    margin: 0 auto;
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
