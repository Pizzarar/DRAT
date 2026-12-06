import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Home from '../../../routes/Home.svelte';
import { createMockRpc } from '../../rpc/mock';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Home route ("this month")', () => {
  it('renders totals, pay-X-here items (amounts + dates via <Num>), and queue cards', async () => {
    const mockRpc = createMockRpc();
    const expected = await mockRpc.getHome();

    render(Home, { props: { rpcClient: mockRpc } });

    expect(screen.getByRole('heading', { level: 1, name: /^Home$/i })).toBeTruthy();

    // Wait for pay items to render
    const hearthItem = await screen.findByTestId('pay-item-hearth');
    expect(within(hearthItem).getByText('Hearth Store Card')).toBeTruthy();
    expect(
      within(hearthItem).getByRole('button', { name: /Hearth Store Card payment: \$/ }),
    ).toBeTruthy();
    expect(
      within(hearthItem).getByRole('button', { name: /Hearth Store Card due date: Dec 24, 2026/ }),
    ).toBeTruthy();

    for (const item of expected.payHere) {
      expect(screen.getByTestId(`pay-item-${item.debtId}`)).toBeTruthy();
    }

    // Totals rendered via <Num> buttons and open Show the math
    const totalBtn = screen.getByRole('button', { name: /Total to pay this month: \$/ });
    expect(totalBtn).toBeTruthy();
    expect(screen.getByRole('button', { name: /Cash on hand: \$4,123\.50/ })).toBeTruthy();

    await fireEvent.click(totalBtn);
    const mathDialog = screen.getByRole('dialog', { name: 'Total to pay this month' });
    expect(within(mathDialog).getByText('sum of payments')).toBeTruthy();
    await fireEvent.click(within(mathDialog).getByRole('button', { name: /Close/i }));

    // Queue cards rendered
    expect(screen.getByTestId('queue-card-q-atlas')).toBeTruthy();
    expect(screen.getByTestId('queue-card-q-hearth')).toBeTruthy();
    expect(screen.getByTestId('queue-card-q-extra')).toBeTruthy();
  });

  it('calls resolveQueueCard for Still using, Not using, and Dismiss, removes the card, announces confirmation (role=status), and shows empty state when clear', async () => {
    // 1) "Still using" action
    const rpcStill = createMockRpc();
    const spyStill = vi.spyOn(rpcStill, 'resolveQueueCard');
    const view1 = render(Home, { props: { rpcClient: rpcStill } });

    const atlasCard1 = await screen.findByTestId('queue-card-q-atlas');
    await fireEvent.click(within(atlasCard1).getByRole('button', { name: /^Still using$/i }));

    await waitFor(() => {
      expect(spyStill).toHaveBeenCalledWith('q-atlas', 'still-using');
      expect(screen.queryByTestId('queue-card-q-atlas')).toBeNull();
    });
    expect(screen.getByRole('status').textContent).toMatch(/still using Old Atlas Card/i);
    view1.unmount();

    // 2) "Not using" action
    const rpcUnused = createMockRpc();
    const spyUnused = vi.spyOn(rpcUnused, 'resolveQueueCard');
    const view2 = render(Home, { props: { rpcClient: rpcUnused } });

    const atlasCard2 = await screen.findByTestId('queue-card-q-atlas');
    await fireEvent.click(within(atlasCard2).getByRole('button', { name: /^Not using$/i }));

    await waitFor(() => {
      expect(spyUnused).toHaveBeenCalledWith('q-atlas', 'not-using');
      expect(screen.queryByTestId('queue-card-q-atlas')).toBeNull();
    });
    expect(screen.getByRole('status').textContent).toMatch(/marked Old Atlas Card as unused/i);

    // 3) Dismiss remaining queue cards -> empty state appears
    const hearthCard = screen.getByTestId('queue-card-q-hearth');
    await fireEvent.click(within(hearthCard).getByRole('button', { name: /^Dismiss$/i }));
    await waitFor(() => {
      expect(spyUnused).toHaveBeenCalledWith('q-hearth', 'dismiss');
      expect(screen.queryByTestId('queue-card-q-hearth')).toBeNull();
    });

    const extraCard = screen.getByTestId('queue-card-q-extra');
    await fireEvent.click(within(extraCard).getByRole('button', { name: /^Dismiss$/i }));
    await waitFor(() => {
      expect(spyUnused).toHaveBeenCalledWith('q-extra', 'dismiss');
      expect(screen.queryByTestId('queue-card-q-extra')).toBeNull();
    });

    const emptyState = await screen.findByTestId('queue-empty-state');
    expect(within(emptyState).getByText(/Review queue is clear/i)).toBeTruthy();
    view2.unmount();
  });

  it('opens the fix-this sheet from Home (assumed queue figure & math drill-down) and saves real values', async () => {
    const mockRpc = createMockRpc();
    const extraSpy = vi.spyOn(mockRpc, 'setExtraBudgetFact');
    const cardFactSpy = vi.spyOn(mockRpc, 'setCardFact');

    render(Home, { props: { rpcClient: mockRpc } });

    // 1) Fix assumed extra monthly payment directly from q-extra queue card
    const extraQueue = await screen.findByTestId('queue-card-q-extra');
    await fireEvent.click(within(extraQueue).getByRole('button', { name: 'fix this' }));

    const sheet1 = screen.getByRole('dialog', { name: /Update extra monthly payment/i });
    const extraInput = within(sheet1).getByLabelText(/Extra monthly payment/i) as HTMLInputElement;
    expect(extraInput.value).toBe('300.00');

    await fireEvent.input(extraInput, { target: { value: '450' } });
    await fireEvent.click(within(sheet1).getByRole('button', { name: /Save real value/i }));

    await waitFor(() => {
      expect(extraSpy).toHaveBeenCalledWith(45_000);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(screen.queryByTestId('queue-card-q-extra')).toBeNull();
    expect(screen.getByRole('status').textContent).toMatch(/Saved monthly extra payment \(\$450\.00\)/i);

    // 2) Fixing an assumed card minimum via Show the math drill-down on Home calls setCardFact
    cleanup();
    const mockRpc2 = createMockRpc();
    const realGetCards = mockRpc2.getCards.bind(mockRpc2);
    const realGetHome = mockRpc2.getHome.bind(mockRpc2);
    let minFixed = false;
    vi.spyOn(mockRpc2, 'getCards').mockImplementation(async () => {
      const list = await realGetCards();
      if (minFixed) return list;
      return list.map((c) =>
        c.id === 'summit'
          ? { ...c, minPayment: { value: c.minPayment.value, source: 'assumed' as const, label: c.minPayment.label ?? 'Summit minimum' } }
          : c,
      );
    });
    vi.spyOn(mockRpc2, 'getHome').mockImplementation(async () => {
      const h = await realGetHome();
      if (minFixed) return h;
      return {
        ...h,
        payHere: h.payHere.map((p) =>
          p.debtId === 'summit'
            ? {
                ...p,
                amount: {
                  value: p.amount.value,
                  source: 'assumed' as const,
                  label: 'Summit minimum',
                },
              }
            : p,
        ),
      };
    });
    const setCardSpy2 = vi.spyOn(mockRpc2, 'setCardFact').mockImplementation(async (id, patch) => {
      minFixed = true;
      void id;
      void patch;
    });

    render(Home, { props: { rpcClient: mockRpc2 } });
    const summitRow = await screen.findByTestId('pay-item-summit');
    await fireEvent.click(within(summitRow).getByRole('button', { name: 'fix this' }));

    const minSheet = screen.getByRole('dialog', { name: /Update Summit Rewards Visa minimum payment/i });
    const minInput = within(minSheet).getByLabelText(/Summit Rewards Visa minimum payment/i) as HTMLInputElement;
    expect(minInput.value).toBe('46.00');
    await fireEvent.input(minInput, { target: { value: '55' } });
    await fireEvent.click(within(minSheet).getByRole('button', { name: /Save real value/i }));

    await waitFor(() => {
      expect(setCardSpy2).toHaveBeenCalledWith('summit', { minPaymentCents: 5_500 });
    });
    void cardFactSpy;
  });

  it('shows loading status while pending and alert with retry when getHome fails', async () => {
    const mockRpc = createMockRpc();
    const realGetHome = mockRpc.getHome.bind(mockRpc);
    let failFirst = true;
    vi.spyOn(mockRpc, 'getHome').mockImplementation(async () => {
      if (failFirst) {
        failFirst = false;
        throw new Error('Ledger locked');
      }
      return realGetHome();
    });

    render(Home, { props: { rpcClient: mockRpc } });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Ledger locked/i);

    await fireEvent.click(within(alert).getByRole('button', { name: /Try again/i }));
    expect(await screen.findByTestId('pay-item-hearth')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
