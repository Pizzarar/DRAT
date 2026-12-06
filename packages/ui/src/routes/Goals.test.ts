import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseDollarsToCents, validateGoalForm, validateIsoDate } from '../lib/components/goals/validation';
import { createMockRpc } from '../lib/rpc/mock';
import Goals from './Goals.svelte';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Goal validation helpers', () => {
  it('converts dollars to integer cents without float drift and validates calendar dates', () => {
    expect(parseDollarsToCents('$1,234.56', { allowZero: false, fieldName: 'Target amount' })).toEqual({
      ok: true,
      cents: 123_456,
    });
    expect(parseDollarsToCents('19.99', { allowZero: false, fieldName: 'Target amount' })).toEqual({
      ok: true,
      cents: 1_999,
    });
    expect(parseDollarsToCents('45.5', { allowZero: false, fieldName: 'Target amount' })).toEqual({
      ok: true,
      cents: 4_550,
    });
    expect(parseDollarsToCents('0', { allowZero: true, fieldName: 'Monthly contribution' })).toEqual({
      ok: true,
      cents: 0,
    });
    expect(parseDollarsToCents('12.345', { allowZero: false, fieldName: 'Target amount' }).ok).toBe(false);
    expect(validateIsoDate('2026-02-29').ok).toBe(false);
    expect(validateIsoDate('2028-02-29')).toEqual({ ok: true, date: '2028-02-29' });
  });
});

describe('parseDollarsToCents edge cases', () => {
  const f = { allowZero: false, fieldName: 'Target amount' };
  it('accepts commas only in valid thousands positions', () => {
    expect(parseDollarsToCents('1,234.56', f)).toEqual({ ok: true, cents: 123_456 });
    expect(parseDollarsToCents('1,234,567', f)).toEqual({ ok: true, cents: 123_456_700 });
    for (const bad of ['1,2,3', '12,34', '1,23,456', ',123', '1234,567', '1,234,']) {
      expect(parseDollarsToCents(bad, f).ok, bad).toBe(false);
    }
  });
  it('accepts ".5" and "5."', () => {
    expect(parseDollarsToCents('.5', f)).toEqual({ ok: true, cents: 50 });
    expect(parseDollarsToCents('5.', f)).toEqual({ ok: true, cents: 500 });
    expect(parseDollarsToCents('.', f).ok).toBe(false);
  });
  it('gives a third decimal place its own precision message; keeps other errors', () => {
    const r = parseDollarsToCents('12.345', f);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/2 decimal places/i);
    const neg = parseDollarsToCents('-5', f);
    if (!neg.ok) expect(neg.error).toMatch(/cannot be negative/i);
    const empty = parseDollarsToCents('  ', f);
    if (!empty.ok) expect(empty.error).toMatch(/^Enter a/);
    const big = parseDollarsToCents('99999999999999999', f);
    if (!big.ok) expect(big.error).toMatch(/too large/i);
    expect(validateIsoDate('2026-13-01').ok).toBe(false);
  });
  it('validateGoalForm returns only changed fields', () => {
    const init = { targetCents: 100_00, targetDate: '2027-01-01', monthlyCents: 10_00 };
    const res = validateGoalForm(
      { targetDollars: '100.00', targetDate: '2027-01-01', monthlyDollars: '20' },
      init,
    );
    expect(res).toEqual({ ok: true, patch: { monthlyCents: 2_000 } });
  });
});

describe('Goals route', () => {
  it('renders savings goals with <Num> values and accessible progressbars with text percentages', async () => {
    const mockRpc = createMockRpc();
    render(Goals, { props: { rpcClient: mockRpc } });

    const emergencyCard = await screen.findByRole('article', {
      name: /Emergency fund \(3 months\)/i,
    });
    const tripCard = screen.getByRole('article', { name: /Coastline trip/i });

    // Emergency fund: $8,400.00 saved of $12,000.00 target -> 70% funded
    const emergencyBar = within(emergencyCard).getByRole('progressbar', {
      name: /Emergency fund \(3 months\) progress/i,
    });
    expect(emergencyBar.getAttribute('aria-valuenow')).toBe('70');
    expect(within(emergencyCard).getByText('70% funded')).toBeTruthy();
    expect(within(emergencyCard).getByRole('button', { name: '$8,400.00' })).toBeTruthy();
    expect(within(emergencyCard).getByRole('button', { name: '$12,000.00' })).toBeTruthy();
    expect(within(emergencyCard).getByRole('button', { name: /\$600\.00/ })).toBeTruthy();

    // Coastline trip: $950.00 saved of $2,500.00 target -> 38% funded
    const tripBar = within(tripCard).getByRole('progressbar', {
      name: /Coastline trip progress/i,
    });
    expect(tripBar.getAttribute('aria-valuenow')).toBe('38');
    expect(within(tripCard).getByText('38% funded')).toBeTruthy();
    expect(within(tripCard).getByRole('button', { name: '$950.00' })).toBeTruthy();
    expect(within(tripCard).getByRole('button', { name: '$2,500.00' })).toBeTruthy();
    expect(within(tripCard).getByRole('button', { name: 'Jun 1, 2027' })).toBeTruthy();
  });

  it('edits a goal via GoalEditSheet, converts dollars to cents, calls updateGoal, recomputes projected numbers, and restores focus', async () => {
    const mockRpc = createMockRpc();
    const updateSpy = vi.spyOn(mockRpc, 'updateGoal');

    render(Goals, { props: { rpcClient: mockRpc } });

    const tripCard = await screen.findByRole('article', { name: /Coastline trip/i });
    // Initially projected finish is Aug 6, 2027 ($2,500 - $950 = $1,550 / $200 = ceil(7.75) = 8 months)
    expect(within(tripCard).getByRole('button', { name: /Aug 6, 2027/ })).toBeTruthy();

    const editBtn = within(tripCard).getByRole('button', { name: /Edit Coastline trip/i });
    editBtn.focus();
    await fireEvent.click(editBtn);

    const dialog = screen.getByRole('dialog', { name: /Coastline trip/i });
    const targetInput = within(dialog).getByLabelText(/Target amount/i) as HTMLInputElement;
    const dateInput = within(dialog).getByLabelText(/Target date/i) as HTMLInputElement;
    const monthlyInput = within(dialog).getByLabelText(/Monthly contribution/i) as HTMLInputElement;

    // Focus moved inside sheet onto the first input
    expect(document.activeElement).toBe(targetInput);
    expect(targetInput.value).toBe('2500.00');
    expect(dateInput.value).toBe('2027-06-01');
    expect(monthlyInput.value).toBe('200.00');

    // Escape closes and returns focus without saving
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(editBtn);
    expect(updateSpy).not.toHaveBeenCalled();

    // Re-open via "fix this" on assumed monthly contribution or Edit button
    const fixBtns = within(tripCard).getAllByRole('button', { name: 'fix this' });
    await fireEvent.click(fixBtns[0]);

    const dialog2 = screen.getByRole('dialog', { name: /Coastline trip/i });
    await fireEvent.input(within(dialog2).getByLabelText(/Target amount/i), {
      target: { value: '4000.00' },
    });
    await fireEvent.input(within(dialog2).getByLabelText(/Target date/i), {
      target: { value: '2027-12-01' },
    });
    await fireEvent.input(within(dialog2).getByLabelText(/Monthly contribution/i), {
      target: { value: '500.00' },
    });

    await fireEvent.click(within(dialog2).getByRole('button', { name: /Save goal/i }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });
    expect(updateSpy).toHaveBeenCalledWith('trip', {
      targetCents: 400_000,
      targetDate: '2027-12-01',
      monthlyCents: 50_000,
    });

    // Re-rendered recomputed numbers:
    // Target = $4,000.00, Monthly = $500.00, Target date = Dec 1, 2027
    // Remaining = $3,050.00 -> Projected finish = ceil(305000/50000) = 7 months -> Jul 6, 2027
    // Needed per month = ceil(305000 / 12) = 25417 cents -> $254.17
    // Progress = round(95000 / 400000 * 100) = 24% funded
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      const updatedTrip = screen.getByRole('article', { name: /Coastline trip/i });
      expect(within(updatedTrip).getByRole('button', { name: '$4,000.00' })).toBeTruthy();
      expect(within(updatedTrip).getByRole('button', { name: '$500.00' })).toBeTruthy();
      expect(within(updatedTrip).getByRole('button', { name: 'Dec 1, 2027' })).toBeTruthy();
      expect(within(updatedTrip).getByRole('button', { name: 'Jul 6, 2027' })).toBeTruthy();
      expect(within(updatedTrip).getByRole('button', { name: '$254.17' })).toBeTruthy();
      expect(within(updatedTrip).getByText('24% funded')).toBeTruthy();
    });

    expect(screen.getByRole('status').textContent).toMatch(/Updated Coastline trip/i);
    expect(document.activeElement).toBe(editBtn);
  });

  it('renders inline validation errors linked via aria-describedby and clears them on input', async () => {
    const mockRpc = createMockRpc();
    const updateSpy = vi.spyOn(mockRpc, 'updateGoal');

    render(Goals, { props: { rpcClient: mockRpc } });

    const tripCard = await screen.findByRole('article', { name: /Coastline trip/i });
    await fireEvent.click(within(tripCard).getByRole('button', { name: /Edit Coastline trip/i }));

    const dialog = screen.getByRole('dialog', { name: /Coastline trip/i });
    const targetInput = within(dialog).getByLabelText(/Target amount/i) as HTMLInputElement;
    const dateInput = within(dialog).getByLabelText(/Target date/i) as HTMLInputElement;
    const monthlyInput = within(dialog).getByLabelText(/Monthly contribution/i) as HTMLInputElement;

    // Enter invalid values: $0 target, empty date, negative monthly contribution
    await fireEvent.input(targetInput, { target: { value: '0' } });
    await fireEvent.input(dateInput, { target: { value: '' } });
    await fireEvent.input(monthlyInput, { target: { value: '-25' } });

    await fireEvent.click(within(dialog).getByRole('button', { name: /Save goal/i }));

    expect(updateSpy).not.toHaveBeenCalled();

    const alerts = within(dialog).getAllByRole('alert');
    expect(alerts.length).toBe(3);

    // Every invalid input has aria-invalid="true" and aria-describedby pointing to its inline error id
    const targetErrId = targetInput.getAttribute('aria-describedby');
    const dateErrId = dateInput.getAttribute('aria-describedby');
    const monthlyErrId = monthlyInput.getAttribute('aria-describedby');

    expect(targetErrId).toBeTruthy();
    expect(dateErrId).toBeTruthy();
    expect(monthlyErrId).toBeTruthy();
    expect(targetInput.getAttribute('aria-invalid')).toBe('true');
    expect(dateInput.getAttribute('aria-invalid')).toBe('true');
    expect(monthlyInput.getAttribute('aria-invalid')).toBe('true');

    expect(document.getElementById(targetErrId!)?.textContent).toMatch(/greater than \$0\.00/i);
    expect(document.getElementById(dateErrId!)?.textContent).toMatch(/target date/i);
    expect(document.getElementById(monthlyErrId!)?.textContent).toMatch(/cannot be negative/i);

    // Fixing target clears only target's aria-describedby + aria-invalid
    await fireEvent.input(targetInput, { target: { value: '3000.50' } });
    expect(targetInput.getAttribute('aria-describedby')).toBeNull();
    expect(targetInput.getAttribute('aria-invalid')).toBeNull();
    expect(monthlyInput.getAttribute('aria-invalid')).toBe('true');
  });

  it('renders empty state and error recovery cleanly', async () => {
    const baseRpc = createMockRpc();
    const emptyGoals = await baseRpc.getGoals();
    let failFirst = true;
    const customRpc = {
      ...baseRpc,
      async getGoals() {
        if (failFirst) {
          failFirst = false;
          throw new Error('Goals storage offline');
        }
        return { ...emptyGoals, goals: [] };
      },
    };

    render(Goals, { props: { rpcClient: customRpc } });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Goals storage offline/i);

    await fireEvent.click(within(alert).getByRole('button', { name: /try again/i }));
    expect(await screen.findByText(/No savings targets are tracked yet/i)).toBeTruthy();
  });

  it('editing only the monthly amount sends only monthlyCents and leaves target/date sources unchanged', async () => {
    const mockRpc = createMockRpc();
    const before = await mockRpc.getGoals();
    const tripBefore = before.goals.find((g) => g.id === 'trip')!;
    const updateSpy = vi.spyOn(mockRpc, 'updateGoal');

    render(Goals, { props: { rpcClient: mockRpc } });
    const tripCard = await screen.findByRole('article', { name: /Coastline trip/i });
    await fireEvent.click(within(tripCard).getByRole('button', { name: /Edit Coastline trip/i }));
    const dialog = screen.getByRole('dialog', { name: /Coastline trip/i });
    await fireEvent.input(within(dialog).getByLabelText(/Monthly contribution/i), {
      target: { value: '300.00' },
    });
    await fireEvent.click(within(dialog).getByRole('button', { name: /Save goal/i }));

    await waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(1));
    expect(updateSpy).toHaveBeenCalledWith('trip', { monthlyCents: 30_000 });

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const after = await mockRpc.getGoals();
    const tripAfter = after.goals.find((g) => g.id === 'trip')!;
    expect(tripAfter.target.source).toBe(tripBefore.target.source);
    expect(tripAfter.targetDate.source).toBe(tripBefore.targetDate.source);
    expect(tripAfter.monthlyContribution.source).toBe('user');
  });

  it('skips the RPC and just closes when nothing changed', async () => {
    const mockRpc = createMockRpc();
    const updateSpy = vi.spyOn(mockRpc, 'updateGoal');
    render(Goals, { props: { rpcClient: mockRpc } });
    const tripCard = await screen.findByRole('article', { name: /Coastline trip/i });
    await fireEvent.click(within(tripCard).getByRole('button', { name: /Edit Coastline trip/i }));
    const dialog = screen.getByRole('dialog', { name: /Coastline trip/i });
    await fireEvent.click(within(dialog).getByRole('button', { name: /Save goal/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(updateSpy).not.toHaveBeenCalled();
  });
});
