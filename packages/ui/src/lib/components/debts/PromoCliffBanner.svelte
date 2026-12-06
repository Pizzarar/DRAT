<script lang="ts">
  import { derived as makeDerived, isDerived, type Resolved } from '@clearpath/contract';
  import type { RpcClient } from '../../rpc/client';
  import { addMonths } from '../../rpc/resolved';
  import type { Card, DebtSchedule, PromoCliff } from '../../rpc/types';
  import Num from '../Num.svelte';

  interface Props {
    promoCliff: PromoCliff;
    debtSchedule?: DebtSchedule;
    card?: Card;
    onfix: (r: Resolved<unknown>) => void;
    rpcClient: Pick<RpcClient, 'sources'>;
  }

  let { promoCliff, debtSchedule, card, onfix, rpcClient }: Props = $props();

  let debtName = $derived(debtSchedule?.name ?? card?.name ?? 'Promotional card');

  let monthlyToClear = $derived.by((): Resolved<number> | null => {
    const firstRow = debtSchedule?.rows[0];
    let startingBalance: Resolved<number> | undefined = card?.balance;
    if (!startingBalance && firstRow && isDerived(firstRow.balance)) {
      const candidate = firstRow.balance.math.inputs[0];
      if (candidate && typeof candidate.value === 'number') {
        startingBalance = candidate as Resolved<number>;
      }
    }
    if (!startingBalance) return null;

    const firstDateIso = firstRow?.month ?? promoCliff.endsOn.value;
    let count = 0;
    while (count < 360 && addMonths(firstDateIso, count) <= promoCliff.endsOn.value) {
      count++;
    }
    const paymentCount = Math.max(1, count);

    let firstDateResolved: Resolved<unknown> | undefined;
    if (debtSchedule && isDerived(debtSchedule.payoffDate)) {
      firstDateResolved = debtSchedule.payoffDate.math.inputs[0];
    }

    const windowPayments = makeDerived(
      paymentCount,
      'monthly payment dates on or before promo end date',
      firstDateResolved ? [firstDateResolved, promoCliff.endsOn] : [promoCliff.endsOn],
      { label: `${debtName} payments before promo ends` },
    );

    return makeDerived(
      Math.ceil(startingBalance.value / paymentCount),
      'ceil(promo balance ÷ payments before promo ends)',
      [startingBalance, windowPayments],
      { label: `${debtName} monthly payment to clear promo` },
    );
  });
</script>

<section
  class="promo-cliff"
  class:promo-cliff--hit={promoCliff.hit}
  class:promo-cliff--cleared={!promoCliff.hit}
  aria-labelledby="promo-cliff-heading"
  data-testid="promo-cliff-banner"
>
  <div class="promo-cliff-header">
    <div class="promo-cliff-titles">
      <span class="promo-eyebrow">Deferred-interest promo cliff</span>
      <h2 id="promo-cliff-heading" class="promo-title">{debtName}</h2>
    </div>
    <span
      class="promo-status-badge"
      class:promo-status-badge--hit={promoCliff.hit}
      class:promo-status-badge--cleared={!promoCliff.hit}
    >
      {promoCliff.hit ? 'Deferred interest hits' : 'Cleared in time'}
    </span>
  </div>

  <p class="promo-copy">
    Promo ends
    <Num
      r={promoCliff.endsOn}
      kind="date"
      contextLabel={`${debtName} promo end date`}
      {onfix}
      {rpcClient}
    />{#if monthlyToClear}:
      pay
      <Num
        r={monthlyToClear}
        kind="money"
        contextLabel={`${debtName} monthly payment to clear promo`}
        {onfix}
        {rpcClient}
      />/mo to clear before expiration, or
    {:else}:
      if not paid in full,
    {/if}
    <Num
      r={promoCliff.deferredInterest}
      kind="money"
      contextLabel={`${debtName} deferred interest`}
      {onfix}
      {rpcClient}
    />
    in deferred interest hits.
  </p>

  <p class="promo-outcome">
    {#if promoCliff.hit}
      With this goal and budget, the promo balance is not cleared in time:
      <Num
        r={promoCliff.balanceAtEnd}
        kind="money"
        contextLabel={`${debtName} balance at promo end`}
        {onfix}
        {rpcClient}
      />
      remains at expiration, adding
      <Num
        r={promoCliff.deferredInterest}
        kind="money"
        contextLabel={`${debtName} deferred interest added`}
        {onfix}
        {rpcClient}
      />
      in deferred interest.
    {:else}
      With this goal and budget, this plan clears the promo in time (balance at promo end:
      <Num
        r={promoCliff.balanceAtEnd}
        kind="money"
        contextLabel={`${debtName} balance at promo end`}
        {onfix}
        {rpcClient}
      />) so deferred interest does not hit.
    {/if}
  </p>
</section>

<style>
  .promo-cliff {
    background: var(--cp-surface);
    border: 2px solid var(--cp-border);
    border-radius: var(--cp-radius-lg);
    padding: var(--cp-space-4);
    display: flex;
    flex-direction: column;
    gap: var(--cp-space-3);
  }

  .promo-cliff--hit {
    background: var(--color-danger-bg);
    border-color: var(--color-danger);
  }

  .promo-cliff--cleared {
    background: var(--cp-badge-user-bg);
    border-color: var(--cp-badge-user-border);
  }

  .promo-cliff-header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--cp-space-2);
  }

  .promo-cliff-titles {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
  }

  .promo-eyebrow {
    font-size: 0.75rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--cp-text-secondary);
  }

  .promo-title {
    margin: 0;
    font-size: 1.125rem;
    font-weight: 700;
    color: var(--cp-text);
  }

  .promo-status-badge {
    display: inline-flex;
    align-items: center;
    padding: 0.25rem 0.625rem;
    border-radius: var(--cp-radius-pill);
    font-size: 0.8125rem;
    font-weight: 700;
    border: 1px solid transparent;
  }

  .promo-status-badge--hit {
    background: var(--cp-surface);
    color: var(--color-danger);
    border-color: var(--color-danger);
  }

  .promo-status-badge--cleared {
    background: var(--cp-surface);
    color: var(--cp-badge-user-text);
    border-color: var(--cp-badge-user-border);
  }

  .promo-copy,
  .promo-outcome {
    margin: 0;
    font-size: 0.9375rem;
    line-height: 1.6;
    color: var(--cp-text);
  }

  .promo-outcome {
    padding-top: var(--cp-space-2);
    border-top: 1px solid var(--cp-border);
    font-weight: 500;
  }
</style>
