import {
  assumed,
  derived,
  stated,
  userSet,
  type Resolved,
  type SourceRef,
} from '@clearpath/contract';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { createMockRpc } from '../rpc/mock';
import Num from './Num.svelte';
import NumGallery from './NumGallery.svelte';

describe('Num formatting', () => {
  it('formats money cents, ISO dates, percents (including bps), and counts inside a button', () => {
    const { unmount: u1 } = render(Num, {
      props: { r: stated(123_456, { label: 'Checking' }), kind: 'money' },
    });
    expect(screen.getByRole('button', { name: '$1,234.56' })).toBeTruthy();
    u1();

    const { unmount: uNeg } = render(Num, {
      props: { r: stated(-3_499, { label: 'Refund' }), kind: 'money' },
    });
    expect(screen.getByRole('button', { name: '-$34.99' })).toBeTruthy();
    uNeg();

    const { unmount: u2 } = render(Num, {
      props: { r: stated('2027-03-06', { label: 'Promo end' }), kind: 'date' },
    });
    expect(screen.getByRole('button', { name: 'Mar 6, 2027' })).toBeTruthy();
    u2();

    const { unmount: u3 } = render(Num, {
      props: {
        r: derived(16.1, '(latest − previous) ÷ previous × 100', [], { label: 'Price hike %' }),
        kind: 'percent',
      },
    });
    expect(screen.getByRole('button', { name: '16.1%' })).toBeTruthy();
    u3();

    const { unmount: uBps } = render(Num, {
      props: { r: stated(2199, { label: 'Summit APR (bps)' }), kind: 'percent' },
    });
    expect(screen.getByRole('button', { name: '21.99%' })).toBeTruthy();
    uBps();

    const { unmount: u4 } = render(Num, {
      props: { r: stated(1234, { label: 'Items count' }), kind: 'count' },
    });
    expect(screen.getByRole('button', { name: '1,234' })).toBeTruthy();
    u4();
  });

  it('renders a range as "lo to hi" inline and inside the math popover', async () => {
    const assumedBudget = assumed(30_000, {
      label: 'Assumed extra monthly payment',
      range: { lo: 20_000, hi: 40_000 },
    });
    render(Num, { props: { r: assumedBudget, kind: 'money' } });

    expect(screen.getByText('$300.00')).toBeTruthy();
    expect(screen.getByText('$200.00 to $400.00')).toBeTruthy();

    const trigger = screen.getByRole('button', { name: /\$300\.00/ });
    await fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('$200.00 to $400.00')).toBeTruthy();
  });

  it('shows visible Assumed badge and fires onfix when clicking "fix this"', async () => {
    const onfix = vi.fn();
    const assumedVal = assumed(30_000, { label: 'Assumed monthly extra' });

    render(Num, { props: { r: assumedVal, kind: 'money', onfix } });

    expect(screen.getByText('Assumed')).toBeTruthy();
    const fixBtn = screen.getByRole('button', { name: 'fix this' });
    await fireEvent.click(fixBtn);

    expect(onfix).toHaveBeenCalledTimes(1);
    expect(onfix).toHaveBeenCalledWith(assumedVal);
    // Clicking "fix this" does not open the math dialog.
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('MathPopover interactions, drill-down, provenance, and focus', () => {
  it('opens a modal dialog on tap showing formula, inputs, and text source badges', async () => {
    const minPay = stated(4_600, { label: 'Summit minimum' });
    const extra = userSet(10_000, { label: 'Extra payment' });
    const totalPay = derived(14_600, 'minimum + extra payment', [minPay, extra], {
      label: 'Total monthly payment',
    });

    render(Num, { props: { r: totalPay, kind: 'money' } });

    const trigger = screen.getByRole('button', { name: '$146.00' });
    await fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Total monthly payment' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBeTruthy();
    // Focus moved inside the dialog.
    expect(dialog.contains(document.activeElement)).toBe(true);

    expect(within(dialog).getByText('minimum + extra payment')).toBeTruthy();
    expect(within(dialog).getByText('Derived')).toBeTruthy();
    expect(within(dialog).getByText('Statement')).toBeTruthy();
    expect(within(dialog).getByText('User')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /Summit minimum: \$46\.00/ })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /Extra payment: \$100\.00/ })).toBeTruthy();
  });

  it('drills into nested derived inputs and navigates back via Back button and breadcrumbs', async () => {
    const jan = stated(8_000, { label: 'Groceries Jan' });
    const feb = stated(10_000, { label: 'Groceries Feb' });
    const subtotal = derived(18_000, 'Jan + Feb', [jan, feb], { label: 'Winter groceries' });
    const misc = userSet(2_000, {
      label: 'Manual adjustment',
      from: [{ kind: 'override', id: 'adj-1' }],
    });
    const grandTotal = derived(
      20_000,
      'winter groceries + manual adjustment',
      [subtotal, misc],
      { label: 'Total winter spend' },
    );

    render(Num, { props: { r: grandTotal, kind: 'money' } });

    await fireEvent.click(screen.getByRole('button', { name: '$200.00' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Total winter spend' })).toBeTruthy();
    expect(within(dialog).getByText('winter groceries + manual adjustment')).toBeTruthy();

    // Drill level 1 -> level 2 (Winter groceries)
    await fireEvent.click(within(dialog).getByRole('button', { name: /Winter groceries: \$180\.00/ }));

    expect(within(dialog).getByRole('heading', { level: 2, name: 'Winter groceries' })).toBeTruthy();
    expect(within(dialog).getByText('Jan + Feb')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /Groceries Jan: \$80\.00/ })).toBeTruthy();

    // Drill level 2 -> level 3 (leaf Groceries Jan)
    await fireEvent.click(within(dialog).getByRole('button', { name: /Groceries Jan: \$80\.00/ }));
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Groceries Jan' })).toBeTruthy();
    expect(within(dialog).getByText('Statement')).toBeTruthy();

    // Back button steps one level up to Winter groceries
    await fireEvent.click(within(dialog).getByRole('button', { name: /Back/i }));
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Winter groceries' })).toBeTruthy();

    // Breadcrumb jumps back to root Total winter spend
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Total winter spend' }));
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Total winter spend' })).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: /Back/i })).toBeNull();
  });

  it('resolves provenance from sources.describe including "(missing)", caches per popover, and follows input naming order', async () => {
    const mockRpc = createMockRpc();
    const describeSpy = vi.spyOn(mockRpc.sources, 'describe');

    const knownRef: SourceRef = { kind: 'balance', id: 'chk' };
    const missingRef: SourceRef = { kind: 'txn', id: 'deleted-999' };

    // 1) Input with explicit r.label
    const namedInput: Resolved<number> = stated(5_000, {
      label: 'Explicit label wins',
      from: [knownRef],
    });
    // 2) Input with NO label -> falls back to described from[0]
    const fromNamedInput: Resolved<number> = stated(3_000, {
      from: [knownRef],
    });
    // 3) Input with NO label and NO from -> falls back to math.formula
    const formulaNamedInput: Resolved<number> = derived(
      2_000,
      'base × multiplier',
      [stated(1_000, { from: [missingRef] })],
    );

    const root: Resolved<number> = derived(
      10_000,
      'sum of three parts',
      [namedInput, fromNamedInput, formulaNamedInput],
      { label: 'Combined figure', from: [missingRef] },
    );

    render(Num, { props: { r: root, kind: 'money', rpcClient: mockRpc } });
    await fireEvent.click(screen.getByRole('button', { name: '$100.00' }));

    const dialog = screen.getByRole('dialog');

    // Wait for async sources.describe resolution
    await waitFor(() => {
      expect(within(dialog).getByText('txn (missing)')).toBeTruthy();
    });

    const expectedChkDesc = 'Everyday Checking ••4417 balance, Nov 2026 statement';

    // Input naming order verified:
    // 1. r.label
    expect(within(dialog).getByText('Explicit label wins')).toBeTruthy();
    // 2. described from[0]
    expect(within(dialog).getByText(expectedChkDesc)).toBeTruthy();
    // 3. formula
    expect(within(dialog).getByText('base × multiplier')).toBeTruthy();

    expect(describeSpy).toHaveBeenCalledTimes(1);

    // Drill into fromNamedInput (whose knownRef was already described): cache prevents re-fetch!
    await fireEvent.click(
      within(dialog).getByRole('button', {
        name: new RegExp(`${expectedChkDesc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: \\$30\\.00`),
      }),
    );
    expect(
      within(dialog).getByRole('heading', {
        level: 2,
        name: expectedChkDesc,
      }),
    ).toBeTruthy();
    expect(describeSpy).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape, Close button, and outside tap, returning focus to the trigger each time', async () => {
    const val = derived(
      5_000,
      'inflows − outflows',
      [stated(8_000, { label: 'Inflows' }), stated(3_000, { label: 'Outflows' })],
      { label: 'Net cash' },
    );

    render(Num, { props: { r: val, kind: 'money' } });
    const trigger = screen.getByRole('button', { name: '$50.00' });

    // 1. Escape closes and returns focus
    await fireEvent.click(trigger);
    const dialog1 = screen.getByRole('dialog');
    expect(dialog1.contains(document.activeElement)).toBe(true);

    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // 2. Close button closes and returns focus
    await fireEvent.click(trigger);
    const dialog2 = screen.getByRole('dialog');
    const closeBtn = within(dialog2).getByRole('button', { name: /Close/i });
    await fireEvent.click(closeBtn);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // 3. Tapping outside (backdrop) closes and returns focus
    await fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toBeTruthy();
    const backdrop = screen.getByTestId('math-popover-backdrop');
    await fireEvent.click(backdrop);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('normalizes -0 and values rounding to 0 across money, percent/bps, and count', () => {
    const cases: Array<{ r: Resolved<number>; kind: 'money' | 'percent' | 'bps' | 'count'; expected: string }> = [
      { r: stated(-0, { label: 'Neg zero cents' }), kind: 'money', expected: '$0.00' },
      { r: stated(-0.4, { label: 'Sub-half-cent' }), kind: 'money', expected: '$0.00' },
      { r: stated(-0.5, { label: 'Half-cent rounds away' }), kind: 'money', expected: '-$0.01' },
      { r: stated(-0, { label: 'Neg zero pct' }), kind: 'percent', expected: '0%' },
      { r: stated(-0.001, { label: 'Tiny neg pct' }), kind: 'percent', expected: '0%' },
      { r: stated(-0.4, { label: 'Tiny neg APR (bps)' }), kind: 'percent', expected: '0%' },
      { r: stated(-0.4, { label: 'Tiny neg bps' }), kind: 'bps', expected: '0%' },
      { r: stated(-0, { label: 'Neg zero count' }), kind: 'count', expected: '0' },
      { r: stated(-0.001, { label: 'Tiny neg count' }), kind: 'count', expected: '0' },
    ];

    for (const c of cases) {
      const { unmount } = render(Num, { props: { r: c.r, kind: c.kind } });
      expect(screen.getByRole('button').textContent?.trim()).toBe(c.expected);
      unmount();
    }
  });

  it('retains in-flight sources.describe results when drilling mid-flight and renders at both levels', async () => {
    let resolveDescribe!: (value: Record<string, string>) => void;
    const describeSpy = vi.fn(
      () =>
        new Promise<Record<string, string>>((resolve) => {
          resolveDescribe = resolve;
        }),
    );
    const slowRpc = { sources: { describe: describeSpy } };

    const rootRef: SourceRef = { kind: 'override', id: 'ovr-1' };
    const childRef: SourceRef = { kind: 'statement', id: 'stmt-1' };

    const child = stated(6_000, { label: 'Card statement balance', from: [childRef] });
    const root = derived(6_000, 'statement balance', [child], {
      label: 'Tracked debt',
      from: [rootRef],
    });

    render(Num, { props: { r: root, kind: 'money', rpcClient: slowRpc } });
    await fireEvent.click(screen.getByRole('button', { name: '$60.00' }));

    const dialog = screen.getByRole('dialog');
    expect(describeSpy).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByText('Loading…')).toBeTruthy();

    // Drill into child BEFORE describe resolves
    await fireEvent.click(
      within(dialog).getByRole('button', { name: /Card statement balance: \$60\.00/ }),
    );
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Card statement balance' })).toBeTruthy();
    expect(within(dialog).getByText('Loading…')).toBeTruthy();

    // Now resolve the deferred describe call
    resolveDescribe({
      'override:ovr-1': 'User note: include card',
      'statement:stmt-1': 'Nov 2026 PDF, line 3',
    });

    // Child level updates from the resolved batch
    await waitFor(() => {
      expect(within(dialog).getByText('Nov 2026 PDF, line 3')).toBeTruthy();
    });
    expect(within(dialog).queryByText('Loading…')).toBeNull();

    // Navigate back to root: root provenance also rendered without re-fetching
    await fireEvent.click(within(dialog).getByRole('button', { name: /Back/i }));
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Tracked debt' })).toBeTruthy();
    expect(within(dialog).getByText('User note: include card')).toBeTruthy();
    expect(within(dialog).queryByText('Loading…')).toBeNull();
    expect(describeSpy).toHaveBeenCalledTimes(1);
  });

  it('renders "<kind> (missing)" when sources.describe rejects instead of staying at Loading…', async () => {
    const failingRpc = {
      sources: {
        describe: vi.fn(() => Promise.reject(new Error('IPC unavailable'))),
      },
    };

    const val = stated(4_500, {
      label: 'Utility charge',
      from: [
        { kind: 'statement', id: 's-broken' },
        { kind: 'txn', id: 't-broken' },
      ],
    });

    render(Num, { props: { r: val, kind: 'money', rpcClient: failingRpc } });
    await fireEvent.click(screen.getByRole('button', { name: '$45.00' }));

    const dialog = screen.getByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByText('statement (missing)')).toBeTruthy();
      expect(within(dialog).getByText('txn (missing)')).toBeTruthy();
    });
    expect(within(dialog).queryByText('Loading…')).toBeNull();
  });

  it('offers "fix this" on assumed inputs in the popover list and when drilled into an assumed value', async () => {
    const onfix = vi.fn();
    const assumedExtra = assumed(30_000, {
      label: 'Assumed extra monthly payment',
      range: { lo: 20_000, hi: 40_000 },
    });
    const userAddOn = userSet(10_000, { label: 'What-if boost' });
    const extraBudget = derived(40_000, 'assumed extra + what-if boost', [assumedExtra, userAddOn], {
      label: 'Extra monthly budget',
    });
    const minPayment = stated(5_000, { label: 'Card minimum' });
    const totalPayment = derived(45_000, 'minimum + extra budget', [minPayment, extraBudget], {
      label: 'Total card payment',
    });

    render(Num, { props: { r: totalPayment, kind: 'money', onfix } });
    const trigger = screen.getByRole('button', { name: '$450.00' });

    // 1. Drill to extraBudget (which lists assumedExtra in its inputs list) and click "fix this" on the input row
    await fireEvent.click(trigger);
    let dialog = screen.getByRole('dialog');
    await fireEvent.click(
      within(dialog).getByRole('button', { name: /Extra monthly budget: \$400\.00/ }),
    );
    const rowFixBtn = within(dialog).getByRole('button', { name: 'fix this' });
    await fireEvent.click(rowFixBtn);

    expect(onfix).toHaveBeenCalledTimes(1);
    expect(onfix).toHaveBeenLastCalledWith(assumedExtra);
    expect(screen.queryByRole('dialog')).toBeNull();

    // 2. Re-open, drill all the way into assumedExtra (stack depth 3), and click "fix this" in the drilled view
    await fireEvent.click(trigger);
    dialog = screen.getByRole('dialog');
    await fireEvent.click(
      within(dialog).getByRole('button', { name: /Extra monthly budget: \$400\.00/ }),
    );
    await fireEvent.click(
      within(dialog).getByRole('button', { name: /Assumed extra monthly payment: \$300\.00/ }),
    );
    expect(
      within(dialog).getByRole('heading', { level: 2, name: 'Assumed extra monthly payment' }),
    ).toBeTruthy();

    const drilledFixBtn = within(dialog).getByRole('button', { name: 'fix this' });
    await fireEvent.click(drilledFixBtn);

    expect(onfix).toHaveBeenCalledTimes(2);
    expect(onfix).toHaveBeenLastCalledWith(assumedExtra);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('NumGallery demo component', () => {
  it('renders derived, assumed with range, and statement fixture numbers and drills through B1 fixtures', async () => {
    render(NumGallery);

    await waitFor(() => {
      expect(screen.getByText('Derived with nested math')).toBeTruthy();
    });

    expect(screen.getByText('$200.00 to $400.00')).toBeTruthy();
    expect(screen.getByText('$4,123.50')).toBeTruthy();

    await fireEvent.click(screen.getByRole('button', { name: 'fix this' }));
    expect(screen.getByRole('status').textContent).toMatch(/Assumed extra monthly payment/);

    // Open statement balance and verify real mock rpc.sources.describe provenance
    await fireEvent.click(screen.getByRole('button', { name: '$4,123.50' }));
    const acctDialog = screen.getByRole('dialog');
    await waitFor(() => {
      expect(
        within(acctDialog).getByText('Everyday Checking ••4417 balance, Nov 2026 statement'),
      ).toBeTruthy();
    });
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    // Verify Debt-free payoff date renders
    const debtPlan = await createMockRpc().getDebtPlan({ goal: 'least-interest' });
    const formattedPayoff = screen
      .getAllByRole('button')
      .find((b) => b.textContent?.includes(debtPlan.payoffDate.value.slice(0, 4)));
    expect(formattedPayoff).toBeTruthy();
  });
});
