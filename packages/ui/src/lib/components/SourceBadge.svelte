<script lang="ts">
  import type { ResolvedSource } from '@clearpath/contract';
  import '../styles/tokens.css';
  import { SOURCE_LABELS } from './format';

  interface Props {
    source: ResolvedSource;
    compact?: boolean;
  }

  let { source, compact = false }: Props = $props();
</script>

<span
  class="cp-source-badge cp-source-{source}"
  class:cp-source-compact={compact}
  data-source={source}
>{SOURCE_LABELS[source]}</span>

<style>
  .cp-source-badge {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-family: var(--cp-font-sans);
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.2;
    letter-spacing: 0.01em;
    padding: 0.1875rem 0.5rem;
    border-radius: var(--cp-radius-pill);
    border: 1px solid transparent;
    white-space: nowrap;
  }

  .cp-source-badge::before {
    font-size: 0.6875rem;
    line-height: 1;
  }

  .cp-source-compact {
    font-size: 0.6875rem;
    padding: 0.125rem 0.375rem;
  }

  .cp-source-statement {
    background: var(--cp-badge-statement-bg);
    border-color: var(--cp-badge-statement-border);
    color: var(--cp-badge-statement-text);
  }
  .cp-source-statement::before {
    content: '▪';
  }

  .cp-source-user {
    background: var(--cp-badge-user-bg);
    border-color: var(--cp-badge-user-border);
    color: var(--cp-badge-user-text);
  }
  .cp-source-user::before {
    content: '✎';
  }

  .cp-source-derived {
    background: var(--cp-badge-derived-bg);
    border-color: var(--cp-badge-derived-border);
    color: var(--cp-badge-derived-text);
  }
  .cp-source-derived::before {
    content: '=';
  }

  .cp-source-assumed {
    background: var(--cp-badge-assumed-bg);
    border-color: var(--cp-badge-assumed-border);
    border-style: dashed;
    color: var(--cp-badge-assumed-text);
  }
  .cp-source-assumed::before {
    content: '~';
  }
</style>
