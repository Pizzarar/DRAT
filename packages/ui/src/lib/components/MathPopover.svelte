<script lang="ts">
  import { isDerived, type Resolved, type SourceRef } from '@clearpath/contract';
  import { onDestroy, onMount, tick } from 'svelte';
  import '../styles/tokens.css';
  import { rpc, type RpcClient } from '../rpc/client';
  import { refKey } from '../rpc/resolved';
  import {
    SOURCE_DESCRIPTIONS,
    formatResolvedRange,
    formatResolvedValue,
    inferInputKind,
    resolveDisplayName,
    type DisplayKind,
  } from './format';
  import Num from './Num.svelte';
  import SourceBadge from './SourceBadge.svelte';

  interface StackEntry {
    r: Resolved<unknown>;
    kind: DisplayKind;
  }

  interface Props {
    root: Resolved<unknown>;
    rootKind: DisplayKind;
    triggerEl?: HTMLElement;
    onclose: () => void;
    onfix?: (r: Resolved<unknown>) => void;
    rpcClient?: Pick<RpcClient, 'sources'>;
  }

  let {
    root,
    rootKind,
    triggerEl,
    onclose,
    onfix,
    rpcClient = rpc,
  }: Props = $props();

  const headingId = `cp-math-heading-${Math.random().toString(36).slice(2, 9)}`;

  // Initialize stack from root prop once per popover mount.
  // svelte-ignore state_referenced_locally
  let stack = $state<StackEntry[]>([{ r: root, kind: rootKind }]);
  let described = $state<Record<string, string>>({});

  // Per-popover provenance cache: avoids duplicate rpc.sources.describe calls across drill-downs.
  const fetchedKeys = new Set<string>();

  let dialogEl = $state<HTMLDivElement | null>(null);
  let closeBtnEl = $state<HTMLButtonElement | null>(null);

  let current = $derived(stack[stack.length - 1]);
  let currentTitle = $derived(resolveDisplayName(current.r, described));
  let currentValue = $derived(formatResolvedValue(current.r, current.kind));
  let currentRange = $derived(formatResolvedRange(current.r, current.kind));

  let destroyed = false;
  onDestroy(() => {
    destroyed = true;
  });

  $effect(() => {
    const needed = new Map<string, SourceRef>();
    const addRefs = (refs?: SourceRef[]) => {
      if (!refs) return;
      for (const ref of refs) {
        const key = refKey(ref);
        if (!fetchedKeys.has(key)) {
          needed.set(key, ref);
        }
      }
    };

    for (const entry of stack) {
      addRefs(entry.r.from);
    }
    if (isDerived(current.r)) {
      for (const inp of current.r.math.inputs) {
        addRefs(inp.from);
      }
    }

    if (needed.size === 0) return;

    const refs = [...needed.values()];
    for (const key of needed.keys()) {
      fetchedKeys.add(key);
    }

    rpcClient.sources
      .describe({ refs })
      .then((result) => {
        if (destroyed) return;
        const next: Record<string, string> = { ...described };
        for (const ref of refs) {
          const key = refKey(ref);
          next[key] = result[key] ?? `${ref.kind} (missing)`;
        }
        described = next;
      })
      .catch(() => {
        if (destroyed) return;
        const next: Record<string, string> = { ...described };
        for (const ref of refs) {
          const key = refKey(ref);
          next[key] = `${ref.kind} (missing)`;
        }
        described = next;
      });
  });

  onMount(() => {
    closeBtnEl?.focus();
  });

  function close() {
    const returnTarget = triggerEl;
    onclose();
    returnTarget?.focus();
    void tick().then(() => {
      returnTarget?.focus();
    });
  }

  function handleFixInPopover(target: Resolved<unknown>) {
    const returnTarget = triggerEl;
    onclose();
    onfix?.(target);
    const active = document.activeElement;
    if (!active || active === document.body || (dialogEl && dialogEl.contains(active))) {
      returnTarget?.focus();
      void tick().then(() => {
        returnTarget?.focus();
      });
    }
  }

  function drillInto(inp: Resolved<unknown>, kind: DisplayKind) {
    stack = [...stack, { r: inp, kind }];
    void tick().then(() => {
      dialogEl?.focus();
    });
  }

  function goBack() {
    if (stack.length <= 1) return;
    stack = stack.slice(0, -1);
    void tick().then(() => {
      dialogEl?.focus();
    });
  }

  function jumpTo(index: number) {
    if (index < 0 || index >= stack.length - 1) return;
    stack = stack.slice(0, index + 1);
    void tick().then(() => {
      dialogEl?.focus();
    });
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

  function handleDocumentClick(e: MouseEvent) {
    const path = e.composedPath();
    if (dialogEl && path.includes(dialogEl)) return;
    if (triggerEl && path.includes(triggerEl)) return;
    close();
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} />
<svelte:document onclick={handleDocumentClick} />

<div class="cp-popover-backdrop" data-testid="math-popover-backdrop">
  <div
    bind:this={dialogEl}
    class="cp-popover"
    role="dialog"
    aria-modal="true"
    aria-labelledby={headingId}
    tabindex="-1"
  >
    <div class="cp-sheet-handle" aria-hidden="true"></div>

    <header class="cp-popover-header">
      <div class="cp-popover-header-top">
        <div class="cp-popover-eyebrow">Show the math</div>
        <button
          bind:this={closeBtnEl}
          type="button"
          class="cp-popover-close"
          aria-label="Close math dialog"
          onclick={close}
        >Close</button>
      </div>

      {#if stack.length > 1}
        <nav class="cp-popover-nav" aria-label="Calculation breadcrumb">
          <button type="button" class="cp-popover-back" onclick={goBack}>
            ← Back
          </button>
          <ol class="cp-breadcrumbs">
            {#each stack as entry, idx}
              <li class="cp-crumb-item">
                {#if idx < stack.length - 1}
                  <button
                    type="button"
                    class="cp-crumb-btn"
                    onclick={() => jumpTo(idx)}
                  >{resolveDisplayName(entry.r, described)}</button>
                  <span class="cp-crumb-sep" aria-hidden="true">/</span>
                {:else}
                  <span class="cp-crumb-current" aria-current="step">
                    {resolveDisplayName(entry.r, described)}
                  </span>
                {/if}
              </li>
            {/each}
          </ol>
        </nav>
      {/if}

      <h2 id={headingId} class="cp-popover-title">{currentTitle}</h2>

      <div class="cp-popover-hero">
        <span class="cp-popover-value">{currentValue}</span>
        <SourceBadge source={current.r.source} />
        {#if current.r.source === 'assumed'}
          <button
            type="button"
            class="cp-popover-fix"
            onclick={() => handleFixInPopover(current.r)}
          >fix this</button>
        {/if}
      </div>
      <p class="cp-popover-source-note">{SOURCE_DESCRIPTIONS[current.r.source]}</p>
    </header>

    <div class="cp-popover-body">
      {#if currentRange}
        <section class="cp-popover-section" aria-label="Estimated range">
          <h3 class="cp-section-heading">Estimated range</h3>
          <p class="cp-popover-range">{currentRange}</p>
        </section>
      {/if}

      {#if isDerived(current.r)}
        <section class="cp-popover-section" aria-label="Formula">
          <h3 class="cp-section-heading">Formula</h3>
          <p class="cp-popover-formula">{current.r.math.formula}</p>
        </section>

        {#if current.r.math.inputs.length > 0}
          <section class="cp-popover-section" aria-label="Inputs">
            <h3 class="cp-section-heading">Inputs ({current.r.math.inputs.length})</h3>
            <ul class="cp-popover-inputs">
              {#each current.r.math.inputs as inp}
                {@const inpKind = inferInputKind(inp, current.kind)}
                {@const inpName = resolveDisplayName(inp, described)}
                <li class="cp-input-row">
                  <div class="cp-input-meta">
                    <span class="cp-input-name">{inpName}</span>
                    <SourceBadge source={inp.source} compact />
                  </div>
                  <div class="cp-input-val">
                    <Num
                      r={inp}
                      kind={inpKind}
                      contextLabel={inpName}
                      onselect={() => drillInto(inp, inpKind)}
                      onfix={(target) => handleFixInPopover(target)}
                      {rpcClient}
                    />
                  </div>
                </li>
              {/each}
            </ul>
          </section>
        {/if}
      {/if}

      {#if current.r.from && current.r.from.length > 0}
        <section class="cp-popover-section" aria-label="Provenance">
          <h3 class="cp-section-heading">Provenance</h3>
          <ul class="cp-popover-sources">
            {#each current.r.from as ref}
              {@const key = refKey(ref)}
              <li class="cp-source-item">
                <span class="cp-source-kind">{ref.kind}</span>
                <span class="cp-source-desc">{described[key] ?? 'Loading…'}</span>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    </div>
  </div>
</div>

<style>
  .cp-popover-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    background: var(--cp-backdrop);
    padding: 0;
    font-family: var(--cp-font-sans);
  }

  /* Narrow-first (< 720px): bottom sheet */
  .cp-popover {
    position: relative;
    width: 100%;
    max-width: 100%;
    max-height: 86vh;
    overflow-y: auto;
    background: var(--cp-surface);
    color: var(--cp-text);
    border-radius: var(--cp-radius-lg) var(--cp-radius-lg) 0 0;
    border-top: 1px solid var(--cp-border);
    box-shadow: var(--cp-shadow-lg);
    outline: none;
  }

  .cp-popover::before {
    content: '';
    display: block;
    height: 3px;
    background: var(--cp-header-surreal-stripe);
  }

  .cp-sheet-handle {
    width: 2.5rem;
    height: 0.25rem;
    border-radius: var(--cp-radius-pill);
    background: var(--cp-border);
    margin: 0.5rem auto 0;
  }

  @media (min-width: 720px) {
    .cp-popover-backdrop {
      align-items: center;
      padding: var(--cp-space-4);
    }

    .cp-popover {
      width: min(34rem, 100%);
      max-height: min(82vh, 44rem);
      border-radius: var(--cp-radius-lg);
      border: 1px solid var(--cp-border);
    }

    .cp-sheet-handle {
      display: none;
    }
  }

  .cp-popover-header {
    background: var(--cp-header-surreal-bg);
    padding: var(--cp-space-3) var(--cp-space-4) var(--cp-space-4);
    border-bottom: 1px solid var(--cp-border-subtle);
  }

  .cp-popover-header-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--cp-space-2);
  }

  .cp-popover-eyebrow {
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--cp-text-secondary);
  }

  .cp-popover-close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: 0 var(--cp-space-3);
    font-family: var(--cp-font-sans);
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--cp-text);
    background: var(--cp-surface);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-md);
    cursor: pointer;
  }

  .cp-popover-close:hover {
    background: var(--cp-surface-subtle);
  }

  .cp-popover-close:focus-visible,
  .cp-popover-back:focus-visible,
  .cp-crumb-btn:focus-visible,
  .cp-popover-fix:focus-visible {
    outline: 2px solid var(--cp-focus-ring);
    outline-offset: 2px;
  }

  .cp-popover-nav {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--cp-space-2);
    margin-top: var(--cp-space-2);
  }

  .cp-popover-back {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: 0 var(--cp-space-3);
    font-family: var(--cp-font-sans);
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--cp-accent-strong);
    background: var(--cp-surface);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-md);
    cursor: pointer;
  }

  .cp-breadcrumbs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem;
    list-style: none;
    margin: 0;
    padding: 0;
    font-size: 0.8125rem;
  }

  .cp-crumb-item {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }

  .cp-crumb-btn {
    display: inline-flex;
    align-items: center;
    min-height: var(--cp-tap-min);
    padding: 0 0.375rem;
    font-family: var(--cp-font-sans);
    font-size: 0.8125rem;
    color: var(--cp-accent);
    background: transparent;
    border: none;
    text-decoration: underline;
    cursor: pointer;
  }

  .cp-crumb-sep {
    color: var(--cp-text-muted);
  }

  .cp-crumb-current {
    font-weight: 600;
    color: var(--cp-text);
    padding: 0 0.25rem;
  }

  .cp-popover-title {
    margin: var(--cp-space-2) 0 var(--cp-space-1);
    font-size: 1.125rem;
    font-weight: 700;
    line-height: 1.3;
    color: var(--cp-text);
  }

  .cp-popover-hero {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--cp-space-2);
    margin-top: var(--cp-space-1);
  }

  .cp-popover-value {
    font-size: 1.5rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--cp-text);
  }

  .cp-popover-fix {
    display: inline-flex;
    align-items: center;
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: 0 var(--cp-space-2);
    font-family: var(--cp-font-sans);
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--cp-accent);
    background: transparent;
    border: none;
    text-decoration: underline;
    cursor: pointer;
  }

  .cp-popover-source-note {
    margin: var(--cp-space-1) 0 0;
    font-size: 0.8125rem;
    color: var(--cp-text-secondary);
  }

  .cp-popover-body {
    padding: var(--cp-space-4);
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-4);
  }

  .cp-popover-section {
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-2);
  }

  .cp-section-heading {
    margin: 0;
    font-size: 0.75rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--cp-text-muted);
  }

  .cp-popover-range {
    margin: 0;
    font-size: 0.9375rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--cp-text);
    background: var(--cp-surface-subtle);
    padding: var(--cp-space-2) var(--cp-space-3);
    border-radius: var(--cp-radius-md);
    border: 1px solid var(--cp-border-subtle);
  }

  .cp-popover-formula {
    margin: 0;
    font-family: var(--cp-font-mono);
    font-size: 0.875rem;
    line-height: 1.45;
    color: var(--cp-text);
    background: var(--cp-surface-subtle);
    padding: var(--cp-space-2) var(--cp-space-3);
    border-radius: var(--cp-radius-md);
    border: 1px solid var(--cp-border-subtle);
  }

  .cp-popover-inputs {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-2);
  }

  .cp-input-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--cp-space-2);
    padding: var(--cp-space-2) var(--cp-space-3);
    background: var(--cp-surface-subtle);
    border: 1px solid var(--cp-border-subtle);
    border-radius: var(--cp-radius-md);
  }

  .cp-input-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--cp-space-2);
    min-width: 0;
  }

  .cp-input-name {
    font-size: 0.875rem;
    font-weight: 500;
    color: var(--cp-text);
  }

  .cp-input-val {
    margin-left: auto;
  }

  .cp-popover-sources {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-2);
  }

  .cp-source-item {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--cp-space-2);
    padding: var(--cp-space-2) var(--cp-space-3);
    background: var(--cp-surface-subtle);
    border: 1px solid var(--cp-border-subtle);
    border-radius: var(--cp-radius-md);
    font-size: 0.875rem;
  }

  .cp-source-kind {
    font-family: var(--cp-font-mono);
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--cp-text-secondary);
    background: var(--cp-surface);
    padding: 0.125rem 0.375rem;
    border-radius: var(--cp-radius-sm);
    border: 1px solid var(--cp-border-subtle);
  }

  .cp-source-desc {
    color: var(--cp-text);
  }
</style>
