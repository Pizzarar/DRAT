<script lang="ts" generics="T = number | string">
  import type { Resolved } from '@clearpath/contract';
  import '../styles/tokens.css';
  import { rpc, type RpcClient } from '../rpc/client';
  import {
    formatResolvedRange,
    formatResolvedValue,
    type DisplayKind,
  } from './format';
  import MathPopover from './MathPopover.svelte';
  import SourceBadge from './SourceBadge.svelte';

  interface Props {
    r: Resolved<T>;
    kind: DisplayKind;
    onfix?: (r: Resolved<T>) => void;
    /** Used internally by MathPopover so tapping an input drills down inside the open dialog. */
    onselect?: () => void;
    /** Optional accessible context prefix when rendered inside an inputs list. */
    contextLabel?: string;
    /** Optional RPC client override (defaults to shared `rpc`). */
    rpcClient?: Pick<RpcClient, 'sources'>;
  }

  let {
    r,
    kind,
    onfix,
    onselect,
    contextLabel,
    rpcClient = rpc,
  }: Props = $props();

  let open = $state(false);
  let buttonEl = $state<HTMLButtonElement | null>(null);

  let formattedValue = $derived(formatResolvedValue(r, kind));
  let formattedRange = $derived(formatResolvedRange(r, kind));
  let ariaLabel = $derived.by(() => {
    if (!contextLabel) return null;
    const base = formattedRange ? `${formattedValue} (${formattedRange})` : formattedValue;
    return `${contextLabel}: ${base}`;
  });

  let buttonAria = $derived({
    ...(onselect
      ? {}
      : { 'aria-haspopup': 'dialog' as const, 'aria-expanded': open }),
    ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
  });

  let optionalPopoverProps = $derived({
    ...(buttonEl ? { triggerEl: buttonEl } : {}),
    ...(onfix ? { onfix: () => onfix(r) } : {}),
  });

  function handleClick() {
    if (onselect) {
      onselect();
      return;
    }
    open = !open;
  }

  function handleFix(e: MouseEvent) {
    e.stopPropagation();
    onfix?.(r);
  }
</script>

<span class="cp-num-wrap">
  <button
    bind:this={buttonEl}
    type="button"
    class="cp-num-btn"
    class:cp-num-assumed={r.source === 'assumed'}
    {...buttonAria}
    onclick={handleClick}
  >
    <span class="cp-num-value">{formattedValue}</span>
    {#if formattedRange}
      <span class="cp-num-range-parens">(<span class="cp-num-range">{formattedRange}</span>)</span>
    {/if}
    {#if r.source === 'assumed'}
      <SourceBadge source="assumed" compact />
    {/if}
  </button>

  {#if r.source === 'assumed' && !onselect}
    <button
      type="button"
      class="cp-num-fix"
      onclick={handleFix}
    >fix this</button>
  {/if}

  {#if open && !onselect}
    <MathPopover
      root={r}
      rootKind={kind}
      onclose={() => {
        open = false;
      }}
      {rpcClient}
      {...optionalPopoverProps}
    />
  {/if}
</span>

<style>
  .cp-num-wrap {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem;
    vertical-align: middle;
    font-family: var(--cp-font-sans);
  }

  .cp-num-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: 0.25rem 0.5rem;
    font-family: inherit;
    font-size: 1em;
    font-weight: 600;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
    color: var(--cp-text);
    background: var(--cp-surface-interactive);
    border: 1px solid var(--cp-border-interactive);
    border-bottom-style: dashed;
    border-radius: var(--cp-radius-sm);
    cursor: pointer;
    text-align: left;
  }

  .cp-num-btn:hover {
    background: var(--cp-surface-interactive-hover);
    border-color: var(--cp-accent);
  }

  .cp-num-btn:focus-visible,
  .cp-num-fix:focus-visible {
    outline: 2px solid var(--cp-focus-ring);
    outline-offset: 2px;
  }

  .cp-num-assumed {
    background: var(--cp-badge-assumed-bg);
    border-color: var(--cp-badge-assumed-border);
  }

  .cp-num-value {
    color: var(--cp-text);
  }

  .cp-num-range-parens {
    font-size: 0.875em;
    font-weight: 500;
    color: var(--cp-text-secondary);
  }

  .cp-num-fix {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: 0 0.375rem;
    font-family: inherit;
    font-size: 0.875em;
    font-weight: 600;
    color: var(--cp-accent);
    background: transparent;
    border: none;
    text-decoration: underline;
    cursor: pointer;
  }

  .cp-num-fix:hover {
    color: var(--cp-accent-strong);
  }
</style>
