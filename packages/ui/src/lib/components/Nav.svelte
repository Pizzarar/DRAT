<script lang="ts">
  import { navigate, toHash, type RouteId } from '../router';

  interface Props {
    current: RouteId;
    onNavigate?: (route: RouteId) => void;
  }

  let { current, onNavigate }: Props = $props();

  interface NavItem {
    route: RouteId;
    label: string;
    isAction?: boolean;
  }

  const items: NavItem[] = [
    { route: 'home', label: 'Home' },
    { route: 'spending', label: 'Spending' },
    { route: 'debts', label: 'Debts' },
    { route: 'goals', label: 'Goals' },
    { route: 'import', label: 'Import', isAction: true },
  ];

  function handleClick(event: MouseEvent, route: RouteId) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    navigate(route);
    onNavigate?.(route);
  }
</script>

<nav class="nav" aria-label="Primary">
  <div class="nav-brand" aria-hidden="true">Clearpath</div>
  <ul class="nav-list">
    {#each items as item (item.route)}
      {@const active = current === item.route}
      <li class="nav-entry" class:nav-entry--action={item.isAction}>
        <a
          href={toHash(item.route)}
          class="nav-link"
          class:nav-link--active={active}
          class:nav-link--action={item.isAction}
          {...(active ? { 'aria-current': 'page' as const } : {})}
          onclick={(e) => handleClick(e, item.route)}
        >
          <span class="nav-icon" aria-hidden="true">
            {#if item.route === 'home'}
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 10.5L12 3l9 7.5" />
                <path d="M5 9.5V20h14V9.5" />
              </svg>
            {:else if item.route === 'spending'}
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 3v9l6 3" />
              </svg>
            {:else if item.route === 'debts'}
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <rect x="2.5" y="5" width="19" height="14" rx="2" />
                <path d="M2.5 10h19" />
              </svg>
            {:else if item.route === 'goals'}
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="9" />
                <circle cx="12" cy="12" r="4" />
                <circle cx="12" cy="12" r="1" fill="currentColor" />
              </svg>
            {:else}
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 15V4" />
                <path d="M8 8l4-4 4 4" />
                <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
              </svg>
            {/if}
          </span>
          <span class="nav-label">{item.label}</span>
        </a>
      </li>
    {/each}
  </ul>
</nav>

<style>
  .nav {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 20;
    background: var(--color-surface);
    border-top: 1px solid var(--color-border);
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }

  .nav-brand {
    display: none;
  }

  .nav-list {
    list-style: none;
    margin: 0;
    padding: var(--space-1);
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: var(--space-1);
  }

  .nav-entry {
    display: flex;
  }

  .nav-link {
    position: relative;
    flex: 1;
    min-height: 48px;
    min-width: var(--tap-min);
    padding: var(--space-1) var(--space-1);
    border-radius: var(--radius);
    border: 1px solid transparent;
    color: var(--color-text-muted);
    text-decoration: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    font-size: 0.75rem;
    line-height: 1.2;
    font-weight: 500;
  }

  .nav-link:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: -2px;
  }

  .nav-link--action {
    border-color: var(--color-border);
  }

  .nav-link--active {
    color: var(--color-accent-strong);
    background: var(--color-accent-subtle);
    border-color: var(--color-accent);
    font-weight: 700;
  }

  /* Structural active bar so active state never relies on color alone */
  .nav-link--active::before {
    content: '';
    position: absolute;
    top: 2px;
    left: 25%;
    right: 25%;
    height: 3px;
    border-radius: 2px;
    background: currentColor;
  }

  .nav-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .nav-label {
    white-space: nowrap;
  }

  @media (min-width: 720px) {
    .nav {
      position: sticky;
      top: 0;
      bottom: auto;
      left: auto;
      right: auto;
      width: 220px;
      min-height: 100vh;
      border-top: none;
      border-right: 1px solid var(--color-border);
      padding: var(--space-5) var(--space-3);
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      flex-shrink: 0;
    }

    .nav-brand {
      display: block;
      font-size: 1.125rem;
      font-weight: 700;
      letter-spacing: 0.01em;
      padding: 0 var(--space-3);
      color: var(--color-text);
    }

    .nav-list {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
      padding: 0;
    }

    .nav-entry--action {
      margin-top: var(--space-3);
      padding-top: var(--space-3);
      border-top: 1px solid var(--color-border);
    }

    .nav-link {
      flex-direction: row;
      justify-content: flex-start;
      gap: var(--space-3);
      padding: var(--space-2) var(--space-3);
      font-size: 0.9375rem;
      min-height: var(--tap-min);
    }

    .nav-link--active::before {
      top: 20%;
      bottom: 20%;
      left: 3px;
      right: auto;
      width: 3px;
      height: auto;
    }
  }
</style>
