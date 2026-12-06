<script lang="ts">
  import type { RpcClient } from '../../rpc/client';
  import type { CategorySpend, SpendByCategory, Transaction } from '../../rpc/types';
  import Num from '../Num.svelte';
  import { formatIsoDate, formatScalar } from '../format';
  import { isSpendTransaction, sharePercent } from './categories';

  interface Props {
    spendByCategory: SpendByCategory;
    transactions: ReadonlyArray<Transaction>;
    rpcClient: RpcClient;
    onpicktxn: (txn: Transaction, triggerEl: HTMLElement) => void;
  }

  let { spendByCategory, transactions, rpcClient, onpicktxn }: Props = $props();

  const UNCAT_KEY = '__uncategorized__';
  const bucketKey = (categoryId: string | null) => (categoryId === null ? UNCAT_KEY : categoryId);

  let expandedKey = $state<string | null>(UNCAT_KEY);

  const allBuckets = $derived<CategorySpend[]>([
    ...spendByCategory.categories,
    spendByCategory.uncategorized,
  ]);

  function txnsForCategory(categoryId: string | null): Transaction[] {
    return transactions.filter((t) => isSpendTransaction(t) && t.categoryId === categoryId);
  }

  function handleCategorizeCta(e: MouseEvent) {
    const btn = e.currentTarget as HTMLButtonElement;
    const uncatTxns = txnsForCategory(null);
    if (expandedKey !== UNCAT_KEY) {
      expandedKey = UNCAT_KEY;
      return;
    }
    if (uncatTxns.length > 0) {
      onpicktxn(uncatTxns[0], btn);
    }
  }

  function toggleBucket(key: string) {
    expandedKey = expandedKey === key ? null : key;
  }
</script>

<section class="panel" aria-labelledby="spend-by-cat-heading">
  <div class="panel-header">
    <div>
      <h2 id="spend-by-cat-heading">Spending by category</h2>
      <p class="exclusion-note">
        Transfers and inflows are excluded; refunds net against their category.
      </p>
    </div>
    <div class="month-total">
      <span class="month-total-label">Total ({formatIsoDate(spendByCategory.month)})</span>
      <Num r={spendByCategory.total} kind="money" {rpcClient} />
    </div>
  </div>

  {#if allBuckets.length === 0}
    <div class="empty-surreal">
      <p class="empty-kicker">✦ CLEAR HORIZON</p>
      <p>No spending recorded for {formatIsoDate(spendByCategory.month)}.</p>
    </div>
  {:else}
    <ul class="bar-list">
      {#each allBuckets as row (bucketKey(row.categoryId))}
        {@const key = bucketKey(row.categoryId)}
        {@const isUncat = row.categoryId === null}
        {@const pct = sharePercent(row.total.value, spendByCategory.total.value)}
        {@const rowTxns = txnsForCategory(row.categoryId)}
        {@const isOpen = expandedKey === key}

        <li class="bar-item" class:bar-item--uncat={isUncat}>
          <div class="bar-top">
            <div class="bar-title-group">
              <span class="bar-label">{row.label}</span>
              <span class="bar-share">{pct}% of month</span>
            </div>
            <div class="bar-actions">
              <Num r={row.total} kind="money" {rpcClient} />
              {#if isUncat && row.total.value > 0}
                <button
                  type="button"
                  class="btn-cta"
                  onclick={handleCategorizeCta}
                >
                  Categorize
                </button>
              {:else}
                <button
                  type="button"
                  class="btn-toggle"
                  aria-expanded={isOpen}
                  aria-label="{isOpen ? 'Hide' : 'Transactions for'} {row.label}"
                  onclick={() => toggleBucket(key)}
                >
                  {isOpen ? 'Hide' : `Transactions (${rowTxns.length})`}
                </button>
              {/if}
            </div>
          </div>

          <div class="bar-track" aria-hidden="true">
            <div
              class="bar-fill"
              class:bar-fill--uncat={isUncat}
              style="width: {pct}%"
            ></div>
          </div>

          {#if isOpen}
            <div class="txn-drawer">
              {#if rowTxns.length === 0}
                <p class="txn-empty">
                  No transactions in {row.label.toLowerCase()} for {formatIsoDate(spendByCategory.month)}.
                </p>
              {:else}
                <p class="txn-hint">Select a transaction to change its category:</p>
                <ul class="txn-list" aria-label="{row.label} transactions">
                  {#each rowTxns as txn (txn.id)}
                    <li>
                      <button
                        type="button"
                        class="txn-row-btn"
                        onclick={(e) => onpicktxn(txn, e.currentTarget)}
                      >
                        <span class="txn-main">
                          <span class="txn-merchant">{txn.merchant}</span>
                          <span class="txn-date">{formatIsoDate(txn.date)}</span>
                        </span>
                        <span class="txn-right">
                          <span class="txn-amount">
                            {formatScalar(-txn.amountCents, 'money')}
                            {#if txn.amountCents > 0}
                              <span class="txn-refund">(refund)</span>
                            {/if}
                          </span>
                          <span class="txn-edit-pill">Change category</span>
                        </span>
                      </button>
                    </li>
                  {/each}
                </ul>
              {/if}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .panel {
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }

  .panel-header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-3);
    border-bottom: 1px solid var(--cp-border-subtle);
    padding-bottom: var(--space-3);
  }

  h2 {
    margin: 0;
    font-size: 1.125rem;
  }

  .exclusion-note {
    margin: var(--space-1) 0 0;
    font-size: 0.875rem;
    color: var(--color-text-muted);
  }

  .month-total {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-1);
  }

  .month-total-label {
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--color-text-muted);
  }

  .bar-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .bar-item {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: 1px solid var(--cp-border-subtle);
    border-radius: var(--radius);
    background: var(--cp-surface);
    min-width: 0;
  }

  .bar-item--uncat {
    border-style: dashed;
    border-color: var(--cp-border-interactive);
    background: var(--cp-surface-subtle);
  }

  .bar-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .bar-title-group {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    min-width: 0;
  }

  .bar-label {
    font-weight: 700;
    font-size: 0.9375rem;
    color: var(--cp-text);
  }

  .bar-share {
    font-size: 0.8125rem;
    font-variant-numeric: tabular-nums;
    color: var(--cp-text-secondary);
  }

  .bar-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .btn-cta,
  .btn-toggle {
    min-height: var(--cp-tap-min);
    min-width: var(--cp-tap-min);
    padding: 0 var(--space-3);
    border-radius: var(--cp-radius-md);
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .btn-cta {
    background: var(--color-accent);
    color: var(--color-accent-contrast);
    border: 1px solid var(--color-accent);
  }

  .btn-toggle {
    background: var(--cp-surface);
    color: var(--cp-text);
    border: 1px solid var(--cp-border);
  }

  .bar-track {
    width: 100%;
    height: 0.625rem;
    background: var(--cp-surface-subtle);
    border: 1px solid var(--cp-border-subtle);
    border-radius: var(--cp-radius-pill);
    overflow: hidden;
  }

  .bar-item--uncat .bar-track {
    background: var(--cp-surface);
  }

  .bar-fill {
    height: 100%;
    min-width: 2px;
    background: var(--color-accent);
    border-radius: var(--cp-radius-pill);
  }

  .bar-fill--uncat {
    background: repeating-linear-gradient(
      -45deg,
      var(--cp-accent-strong),
      var(--cp-accent-strong) 5px,
      var(--cp-accent) 5px,
      var(--cp-accent) 10px
    );
  }

  .txn-drawer {
    margin-top: var(--space-1);
    padding-top: var(--space-2);
    border-top: 1px solid var(--cp-border-subtle);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .txn-hint,
  .txn-empty {
    margin: 0;
    font-size: 0.8125rem;
    color: var(--cp-text-secondary);
  }

  .txn-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .txn-row-btn {
    width: 100%;
    min-height: var(--cp-tap-min);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-md);
    background: var(--cp-surface);
    color: var(--cp-text);
    cursor: pointer;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    text-align: left;
  }

  .txn-row-btn:hover {
    background: var(--cp-surface-interactive-hover);
    border-color: var(--cp-accent);
  }

  .txn-main {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .txn-merchant {
    font-weight: 600;
    font-size: 0.9375rem;
    overflow-wrap: anywhere;
  }

  .txn-date {
    font-size: 0.8125rem;
    color: var(--cp-text-secondary);
  }

  .txn-right {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .txn-amount {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    font-size: 0.9375rem;
  }

  .txn-refund {
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--cp-text-secondary);
  }

  .txn-edit-pill {
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--cp-accent-strong);
    background: var(--color-accent-subtle);
    border: 1px solid var(--cp-badge-statement-border);
    padding: 0.125rem 0.5rem;
    border-radius: var(--cp-radius-pill);
  }

  .empty-surreal {
    padding: var(--space-4);
    border-radius: var(--radius);
    background: var(--cp-header-surreal-bg);
    border: 1px solid var(--cp-border-subtle);
  }

  .empty-kicker {
    margin: 0 0 var(--space-1);
    font-family: var(--font-mono);
    font-size: 0.75rem;
    letter-spacing: 0.06em;
    color: var(--cp-accent);
  }

  .empty-surreal p:last-child {
    margin: 0;
    color: var(--cp-text-secondary);
  }
</style>
