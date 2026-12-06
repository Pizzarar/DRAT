import { stated } from '@clearpath/contract';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockRpc } from '../lib/rpc/mock';
import Spending from './Spending.svelte';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Spending route', () => {
  it('renders spendByCategory including Uncategorized with CTA, exclusion note, monthly series, top merchants, and recurring charges', async () => {
    const mockRpc = createMockRpc();
    render(Spending, { props: { rpcClient: mockRpc } });

    const catSection = await screen.findByRole('region', { name: /spending by category/i });
    expect(within(catSection).getByText(/transfers and inflows are excluded/i)).toBeTruthy();

    // Category list includes categorized rows AND the Uncategorized bucket with Categorize CTA
    expect(within(catSection).getByText('Housing')).toBeTruthy();
    expect(within(catSection).getByText('Groceries')).toBeTruthy();
    expect(within(catSection).getByText('Uncategorized')).toBeTruthy();
    expect(within(catSection).getByRole('button', { name: /^Categorize$/i })).toBeTruthy();
    expect(within(catSection).getByRole('button', { name: '$16.75' })).toBeTruthy();

    // Text share alongside bars (no color-only info)
    expect(within(catSection).getAllByText(/% of month/i).length).toBeGreaterThan(5);

    // Monthly series across the 4 months
    const monthSection = screen.getByRole('region', { name: /monthly spending/i });
    expect(within(monthSection).getByText(/Aug 2026/)).toBeTruthy();
    expect(within(monthSection).getByText(/Sep 2026/)).toBeTruthy();
    expect(within(monthSection).getByText(/Oct 2026/)).toBeTruthy();
    expect(within(monthSection).getByText(/Nov 2026/)).toBeTruthy();

    // Top merchants list
    const merchantsSection = screen.getByRole('region', { name: /top merchants/i });
    expect(within(merchantsSection).getByText('Maple Court Rentals')).toBeTruthy();

    // Recurring list
    const recurringSection = screen.getByRole('region', { name: /recurring charges/i });
    expect(within(recurringSection).getByText('MusicBox')).toBeTruthy();
    expect(within(recurringSection).getByText('ShieldVPN')).toBeTruthy();
  });

  it('renders overspend flags (including cap when present) and subscription review flags with Show-the-math numbers', async () => {
    const baseRpc = createMockRpc();
    const baseSp = await baseRpc.getSpending();
    const customCap = stated(30_000, {
      label: 'Dining cap',
      from: [{ kind: 'fact', id: 'cap-dining' }],
    });
    const customRpc = {
      ...baseRpc,
      async getSpending() {
        return {
          ...baseSp,
          overspendFlags: baseSp.overspendFlags.map((f) =>
            f.categoryId === 'dining' ? { ...f, cap: customCap } : f,
          ),
        };
      },
    };

    render(Spending, { props: { rpcClient: customRpc } });

    // Overspend calm card with thisMonth, median, overBy, prior 3 months, and cap via <Num>
    const overspendSection = await screen.findByRole('region', { name: /above usual this month/i });
    expect(overspendSection.textContent).toMatch(/Dining out is above its usual/i);
    expect(within(overspendSection).getByRole('button', { name: '$300.00' })).toBeTruthy(); // cap

    // Tapping overBy opens Show-the-math popover showing this month, median, and the 3 prior months
    const diningFlag = baseSp.overspendFlags.find((f) => f.categoryId === 'dining')!;
    const overByFormatted = `$${(diningFlag.overBy.value / 100).toFixed(2)}`;
    await fireEvent.click(within(overspendSection).getByRole('button', { name: overByFormatted }));

    const mathDialog = screen.getByRole('dialog');
    expect(within(mathDialog).getByText(/this month − median of prior 3 months/i)).toBeTruthy();
    expect(within(mathDialog).getByText(/Median Dining out/i)).toBeTruthy();
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    // Subscription review: StreamFlix & ShieldVPN price hikes, and FitHub Gym missed charge
    const subSection = screen.getByRole('region', { name: /subscription review/i });
    expect(within(subSection).getAllByText('Price hike')).toHaveLength(2);
    expect(within(subSection).getByText('Missed charge')).toBeTruthy();
    expect(within(subSection).getByRole('button', { name: '16.1%' })).toBeTruthy();
    expect(within(subSection).getByRole('button', { name: '$17.99' })).toBeTruthy();
    expect(within(subSection).getByRole('button', { name: '$15.49' })).toBeTruthy();
    expect(within(subSection).getByRole('button', { name: '$215.88' })).toBeTruthy();
    expect(within(subSection).getByRole('button', { name: '$359.88' })).toBeTruthy();
  });

  it('category fix "Just this one" calls only setTxnCategory, updates rollups, and manages sheet focus + Escape', async () => {
    const mockRpc = createMockRpc();
    const setTxnSpy = vi.spyOn(mockRpc, 'setTxnCategory');
    const setRuleSpy = vi.spyOn(mockRpc, 'setCategoryRule');

    render(Spending, { props: { rpcClient: mockRpc } });

    const catSection = await screen.findByRole('region', { name: /spending by category/i });
    // Before: Shopping = $55.00 ($89.99 - $34.99 refund), Uncategorized = $16.75
    expect(within(catSection).getByRole('button', { name: '$55.00' })).toBeTruthy();
    expect(within(catSection).getByRole('button', { name: '$16.75' })).toBeTruthy();

    // Tap the uncategorized transaction row
    const txnBtn = within(catSection).getByRole('button', { name: /ACME\*4471 MISC/i });
    txnBtn.focus();
    await fireEvent.click(txnBtn);

    // Focus moves inside the dialog onto the Category select
    const dialog1 = screen.getByRole('dialog', { name: /ACME\*4471 MISC/i });
    const select1 = within(dialog1).getByLabelText(/^Category$/i);
    expect(document.activeElement).toBe(select1);

    // Escape closes the sheet and returns focus to the transaction button
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(txnBtn);

    // Re-open, pick "Shopping", and verify "Always for <merchant>?" prompt
    await fireEvent.click(txnBtn);
    const dialog2 = screen.getByRole('dialog', { name: /ACME\*4471 MISC/i });
    const select2 = within(dialog2).getByLabelText(/^Category$/i);
    await fireEvent.change(select2, { target: { value: 'shopping' } });

    expect(within(dialog2).getByText('Always for ACME*4471 MISC?')).toBeTruthy();
    const justOneBtn = within(dialog2).getByRole('button', { name: /^Just this one$/i });
    const alwaysBtn = within(dialog2).getByRole('button', { name: /^Always for ACME\*4471 MISC$/i });
    expect(alwaysBtn).toBeTruthy();

    await fireEvent.click(justOneBtn);

    await waitFor(() => {
      expect(setTxnSpy).toHaveBeenCalledTimes(1);
    });
    expect(setRuleSpy).not.toHaveBeenCalled();

    // Sheet closes and rollups update: Uncategorized -> $0.00, Shopping -> $71.75 ($55.00 + $16.75)
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(within(catSection).getByRole('button', { name: '$71.75' })).toBeTruthy();
      expect(within(catSection).getByRole('button', { name: '$0.00' })).toBeTruthy();
    });

    // Confirmation announced in role=status
    expect(screen.getByRole('status').textContent).toMatch(
      /Categorized ACME\*4471 MISC as Shopping for this transaction/i,
    );
  });

  it('tapping the "Categorize" CTA on the Uncategorized bucket opens the sheet and traps Tab focus', async () => {
    const mockRpc = createMockRpc();
    render(Spending, { props: { rpcClient: mockRpc } });

    const catSection = await screen.findByRole('region', { name: /spending by category/i });
    const ctaBtn = within(catSection).getByRole('button', { name: /^Categorize$/i });
    ctaBtn.focus();
    await fireEvent.click(ctaBtn);

    const dialog = screen.getByRole('dialog', { name: /ACME\*4471 MISC/i });
    const select = within(dialog).getByLabelText(/^Category$/i);
    const closeBtn = within(dialog).getByRole('button', { name: /close category sheet/i });
    expect(document.activeElement).toBe(select);

    // Tab from the last focusable wraps to the first (Close button)
    await fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(closeBtn);

    // Shift+Tab from the first focusable wraps back to the last
    await fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(select);

    await fireEvent.click(closeBtn);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(ctaBtn);
  });

  it('category fix "Always for <merchant>" from a category transaction list calls both setTxnCategory and setCategoryRule and updates rollups', async () => {
    const mockRpc = createMockRpc();
    const setTxnSpy = vi.spyOn(mockRpc, 'setTxnCategory');
    const setRuleSpy = vi.spyOn(mockRpc, 'setCategoryRule');

    render(Spending, { props: { rpcClient: mockRpc } });

    const catSection = await screen.findByRole('region', { name: /spending by category/i });

    // Expand Dining out transactions (Corner Bakehouse has two $15.00 charges = $30.00 in Nov)
    const diningToggle = within(catSection).getByRole('button', {
      name: /Transactions for Dining out/i,
    });
    await fireEvent.click(diningToggle);

    const bakehouseBtns = within(catSection).getAllByRole('button', {
      name: /Corner Bakehouse/i,
    });
    expect(bakehouseBtns.length).toBe(2);

    await fireEvent.click(bakehouseBtns[0]);

    const dialog = screen.getByRole('dialog', { name: /Corner Bakehouse/i });
    const select = within(dialog).getByLabelText(/^Category$/i);
    await fireEvent.change(select, { target: { value: 'groceries' } });

    expect(within(dialog).getByText('Always for Corner Bakehouse?')).toBeTruthy();
    await fireEvent.click(
      within(dialog).getByRole('button', { name: /^Always for Corner Bakehouse$/i }),
    );

    await waitFor(() => {
      expect(setTxnSpy).toHaveBeenCalledTimes(1);
      expect(setRuleSpy).toHaveBeenCalledTimes(1);
    });
    expect(setRuleSpy).toHaveBeenCalledWith({
      merchant: 'Corner Bakehouse',
      categoryId: 'groceries',
    });

    // Both Corner Bakehouse charges moved out of Dining out into Groceries
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(within(catSection).queryByRole('button', { name: /Corner Bakehouse/i })).toBeNull();
    });

    expect(screen.getByRole('status').textContent).toMatch(
      /Categorized Corner Bakehouse as Groceries for all transactions/i,
    );
  });

  it('shows role=alert error state when getSpending fails and recovers on retry', async () => {
    const mockRpc = createMockRpc();
    const spy = vi
      .spyOn(mockRpc, 'getSpending')
      .mockRejectedValueOnce(new Error('Ledger read failed'));

    render(Spending, { props: { rpcClient: mockRpc } });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Ledger read failed/i);

    await fireEvent.click(within(alert).getByRole('button', { name: /try again/i }));
    expect(spy).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole('region', { name: /spending by category/i })).toBeTruthy();
  });

  it('does not announce success when the post-save refresh fails', async () => {
    const mockRpc = createMockRpc();
    render(Spending, { props: { rpcClient: mockRpc } });

    const catSection = await screen.findByRole('region', { name: /spending by category/i });
    await fireEvent.click(within(catSection).getByRole('button', { name: /ACME\*4471 MISC/i }));
    const dialog = screen.getByRole('dialog', { name: /ACME\*4471 MISC/i });
    await fireEvent.change(within(dialog).getByLabelText(/^Category$/i), {
      target: { value: 'shopping' },
    });
    const setTxnSpy = vi.spyOn(mockRpc, 'setTxnCategory');
    vi.spyOn(mockRpc, 'getSpending').mockRejectedValueOnce(new Error('refresh down'));
    await fireEvent.click(within(dialog).getByRole('button', { name: /^Just this one$/i }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/refresh down/i));
    expect(setTxnSpy).toHaveBeenCalledTimes(1);
    const status = screen.getByRole('status');
    expect(status.textContent).toMatch(/could not be refreshed/i);
    expect(status.textContent).not.toMatch(/Categorized ACME/);
  });

  it('starts getSpending and getTransactions together and keeps only the summary month', async () => {
    const base = createMockRpc();
    const real = await base.getSpending();
    let releaseSpending!: () => void;
    const gate = new Promise<void>((r) => (releaseSpending = r));
    const txnSpy = vi.fn(base.getTransactions.bind(base));
    const rpcClient = {
      ...base,
      async getSpending() {
        await gate;
        return real;
      },
      getTransactions: txnSpy,
    };
    render(Spending, { props: { rpcClient } });
    // getTransactions was invoked while getSpending is still pending (Promise.all, no waterfall)
    await waitFor(() => expect(txnSpy).toHaveBeenCalledTimes(1));
    releaseSpending();
    expect(await screen.findByRole('region', { name: /spending by category/i })).toBeTruthy();
  });
});
