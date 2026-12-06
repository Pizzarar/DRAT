import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Debts from '../../../routes/Debts.svelte';
import { formatResolvedValue } from '../format';
import { createMockRpc } from '../../rpc/mock';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function getRenderedDebtOrder(): string[] {
  return screen
    .getAllByTestId(/^debt-card-/)
    .map((el) => el.getAttribute('data-testid')!.replace('debt-card-', ''));
}

describe('Debts route (payoff planner, what-ifs, promo cliff, fix-this)', () => {
  it('renders payoff plan, neutral copy, and prominent promo cliff; switching goal changes numbers and promo outcome', async () => {
    const mockRpc = createMockRpc();
    const liPlan = await mockRpc.getDebtPlan({ goal: 'least-interest' });
    const fcPlan = await mockRpc.getDebtPlan({ goal: 'free-cash-soonest' });

    const { container } = render(Debts, { props: { rpcClient: mockRpc } });

    // Wait for initial plan (least-interest)
    const cliffBanner = await screen.findByTestId('promo-cliff-banner');
    expect(within(cliffBanner).getByText(/Cleared in time/i)).toBeTruthy();
    expect(within(cliffBanner).getByRole('button', { name: /promo end date: Mar 6, 2027/i })).toBeTruthy();
    expect(within(cliffBanner).getByRole('button', { name: /monthly payment to clear promo: \$240\.00/i })).toBeTruthy();
    expect(within(cliffBanner).getByRole('button', { name: /Hearth Store Card deferred interest: \$184\.00/i })).toBeTruthy();

    const liInterestText = formatResolvedValue(liPlan.totalInterest, 'money');
    expect(
      screen.getByRole('button', {
        name: new RegExp(`Total interest summary: ${liInterestText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
      }),
    ).toBeTruthy();

    // Neutral calculator copy: never contains "you should"
    expect(container.textContent?.toLowerCase()).not.toContain('you should');
    expect(container.textContent).toMatch(/With this goal/i);

    // Switch goal to "Free up monthly cash soonest"
    const freeCashRadio = screen.getByRole('radio', { name: /Free up monthly cash soonest/i });
    await fireEvent.click(freeCashRadio);

    const fcInterestText = formatResolvedValue(fcPlan.totalInterest, 'money');
    expect(fcInterestText).not.toBe(liInterestText);

    await waitFor(() => {
      expect(
        screen.getByRole('button', {
          name: new RegExp(`Total interest summary: ${fcInterestText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
        }),
      ).toBeTruthy();
    });

    // Under free-cash-soonest, deferred interest promo cliff hits
    const updatedCliff = screen.getByTestId('promo-cliff-banner');
    expect(within(updatedCliff).getByText(/^Deferred interest hits$/i)).toBeTruthy();
    expect(within(updatedCliff).getByText(/not cleared in time/i)).toBeTruthy();
    expect(within(updatedCliff).getByRole('button', { name: /balance at promo end: \$860\.00/i })).toBeTruthy();
    expect(getRenderedDebtOrder()[0]).toBe('ridge');
  });

  it('validates extra monthly payment, avoids per-keystroke RPC spam, lowers total interest / moves payoff earlier on submit, and exposes input in Show the math', async () => {
    const mockRpc = createMockRpc();
    const basePlan = await mockRpc.getDebtPlan({ goal: 'least-interest' });
    const boostedPlan = await mockRpc.getDebtPlan({
      goal: 'least-interest',
      extraPaymentCents: 25_000,
    });
    expect(boostedPlan.totalInterest.value).toBeLessThan(basePlan.totalInterest.value);
    expect(boostedPlan.payoffDate.value < basePlan.payoffDate.value).toBe(true);

    const planSpy = vi.spyOn(mockRpc, 'getDebtPlan');
    render(Debts, { props: { rpcClient: mockRpc } });

    await screen.findByTestId('debt-card-hearth');
    expect(planSpy).toHaveBeenCalledTimes(1);

    const extraInput = screen.getByLabelText(/Extra monthly payment/i) as HTMLInputElement;

    // Keystrokes via input event do NOT spam getDebtPlan
    await fireEvent.input(extraInput, { target: { value: '2' } });
    await fireEvent.input(extraInput, { target: { value: '25' } });
    await fireEvent.input(extraInput, { target: { value: '250' } });
    expect(planSpy).toHaveBeenCalledTimes(1);

    // Invalid negative value sets alert + aria-invalid without calling RPC
    await fireEvent.input(extraInput, { target: { value: '-50' } });
    await fireEvent.click(screen.getByRole('button', { name: /^Apply$/i }));
    expect(screen.getByRole('alert').textContent).toMatch(/non-negative dollar amount/i);
    expect(extraInput.getAttribute('aria-invalid')).toBe('true');
    expect(planSpy).toHaveBeenCalledTimes(1);

    // Valid dollar amount ($250 -> 25000 cents) applied via Apply button
    await fireEvent.input(extraInput, { target: { value: '250' } });
    await fireEvent.click(screen.getByRole('button', { name: /^Apply$/i }));

    await waitFor(() => {
      expect(planSpy).toHaveBeenLastCalledWith({
        goal: 'least-interest',
        extraPaymentCents: 25_000,
      });
    });

    const boostedInterestText = formatResolvedValue(boostedPlan.totalInterest, 'money');
    const boostedPayoffText = formatResolvedValue(boostedPlan.payoffDate, 'date');

    await waitFor(() => {
      expect(
        screen.getByRole('button', {
          name: new RegExp(`Total interest summary: ${boostedInterestText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
        }),
      ).toBeTruthy();
      expect(
        screen.getByRole('button', {
          name: new RegExp(`Debt-free date summary: ${boostedPayoffText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
        }),
      ).toBeTruthy();
    });

    // Open Show the math on Extra monthly budget -> shows Extra payment (what-if): $250.00
    const extraBudgetBtn = screen.getByRole('button', { name: /Extra monthly budget: \$550\.00/ });
    await fireEvent.click(extraBudgetBtn);
    const dialog = screen.getByRole('dialog', { name: 'Extra monthly budget' });
    expect(within(dialog).getByRole('button', { name: /Extra payment \(what-if\): \$250\.00/ })).toBeTruthy();
    await fireEvent.click(within(dialog).getByRole('button', { name: /Close/i }));
  });

  it('reorders debts when "Pay this one off first" override is selected and includes override in Show the math', async () => {
    const mockRpc = createMockRpc();
    render(Debts, { props: { rpcClient: mockRpc } });

    await screen.findByTestId('debt-card-hearth');
    expect(getRenderedDebtOrder()).toEqual(['hearth', 'summit', 'ridge', 'car']);

    const overrideSelect = screen.getByLabelText(/Pay this one off first/i) as HTMLSelectElement;
    await fireEvent.change(overrideSelect, { target: { value: 'summit' } });

    await waitFor(() => {
      expect(getRenderedDebtOrder()[0]).toBe('summit');
    });
    expect(within(screen.getByTestId('debt-card-summit')).getByText('Priority #1')).toBeTruthy();

    // Open Show the math on Summit month 1 payment -> override is visible in inputs
    const summitCardEl = screen.getByTestId('debt-card-summit');
    const m1Btn = within(summitCardEl).getByRole('button', { name: /Summit Rewards Visa month 1 payment:/ });
    await fireEvent.click(m1Btn);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Pay Summit Rewards Visa first/i)).toBeTruthy();
    await fireEvent.click(within(dialog).getByRole('button', { name: /Close/i }));

    // Selecting "No override" restores original goal priority
    await fireEvent.change(overrideSelect, { target: { value: '' } });
    await waitFor(() => {
      expect(getRenderedDebtOrder()[0]).toBe('hearth');
    });
  });

  it('opens the accessible fix-this sheet on an assumed card APR, saves via setCardFact, and recomputes the plan', async () => {
    const mockRpc = createMockRpc();
    const setFactSpy = vi.spyOn(mockRpc, 'setCardFact');
    const planBefore = await mockRpc.getDebtPlan({ goal: 'least-interest' });

    render(Debts, { props: { rpcClient: mockRpc } });

    const ridgeCard = await screen.findByTestId('debt-card-ridge');
    // Ridge starts at Priority #3 with an assumed 18.99% APR
    expect(within(ridgeCard).getByText('Priority #3')).toBeTruthy();
    const fixBtn = within(ridgeCard).getByRole('button', { name: 'fix this' });
    await fireEvent.click(fixBtn);

    const dialog = screen.getByRole('dialog', { name: /Update Ridge Cash Card APR/i });
    const aprInput = within(dialog).getByLabelText(/Ridge Cash Card APR/i) as HTMLInputElement;
    expect(aprInput.value).toBe('18.99');

    // Validation check inside sheet
    await fireEvent.input(aprInput, { target: { value: '150' } });
    await fireEvent.click(within(dialog).getByRole('button', { name: /Save real value/i }));
    expect(within(dialog).getByRole('alert').textContent).toMatch(/between 0% and 100%/i);
    expect(setFactSpy).not.toHaveBeenCalled();

    // Enter real APR 26.50% -> 2650 bps (outranks Summit's 21.99%)
    await fireEvent.input(aprInput, { target: { value: '26.5' } });
    await fireEvent.click(within(dialog).getByRole('button', { name: /Save real value/i }));

    await waitFor(() => {
      expect(setFactSpy).toHaveBeenCalledWith('ridge', { aprBps: 2650 });
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    // Recomputed: Ridge moves to Priority #2, APR is now 26.5% user fact (no longer "fix this" on Ridge card)
    await waitFor(() => {
      const updatedRidge = screen.getByTestId('debt-card-ridge');
      expect(within(updatedRidge).getByText('Priority #2')).toBeTruthy();
      expect(within(updatedRidge).queryByRole('button', { name: 'fix this' })).toBeNull();
      expect(within(updatedRidge).getByRole('button', { name: /Ridge Cash Card APR: 26\.5%/ })).toBeTruthy();
    });

    const planAfter = await mockRpc.getDebtPlan({ goal: 'least-interest' });
    expect(planAfter.totalInterest.value).not.toBe(planBefore.totalInterest.value);
    const updatedInterestText = formatResolvedValue(planAfter.totalInterest, 'money');
    expect(
      screen.getByRole('button', {
        name: new RegExp(`Total interest summary: ${updatedInterestText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
      }),
    ).toBeTruthy();
  });

  it('expands and collapses per-debt monthly schedules cleanly', async () => {
    const mockRpc = createMockRpc();
    render(Debts, { props: { rpcClient: mockRpc } });

    const hearthCard = await screen.findByTestId('debt-card-hearth');
    const toggleBtn = within(hearthCard).getByRole('button', { name: /Show monthly schedule/i });
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

    await fireEvent.click(toggleBtn);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(
      within(hearthCard).getByRole('button', { name: /Hearth Store Card 2026-12-06 payment:/ }),
    ).toBeTruthy();

    await fireEvent.click(toggleBtn);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
  });

  it('renders role=alert error banner with retry when getDebtPlan rejects', async () => {
    const mockRpc = createMockRpc();
    const realGetPlan = mockRpc.getDebtPlan.bind(mockRpc);
    let failFirst = true;
    vi.spyOn(mockRpc, 'getDebtPlan').mockImplementation(async (req) => {
      if (failFirst) {
        failFirst = false;
        throw new Error('Engine unavailable');
      }
      return realGetPlan(req);
    });

    render(Debts, { props: { rpcClient: mockRpc } });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Engine unavailable/i);

    await fireEvent.click(within(alert).getByRole('button', { name: /Try again/i }));
    expect(await screen.findByTestId('debt-card-hearth')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
