import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.svelte';
import Nav from './lib/components/Nav.svelte';
import { rpc } from './lib/rpc/client';

beforeEach(() => {
  window.location.hash = '';
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('First-run flow', () => {
  it('validates passphrase minimum length, confirmation match, and show/hide toggle', async () => {
    const createSpy = vi.spyOn(rpc, 'createVault');
    render(App);

    const passInput = screen.getByLabelText(/^Passphrase/i) as HTMLInputElement;
    const confirmInput = screen.getByLabelText(/^Confirm passphrase/i) as HTMLInputElement;
    const submitBtn = screen.getByRole('button', { name: /create passphrase/i });

    expect(passInput.type).toBe('password');
    expect(confirmInput.type).toBe('password');

    // Too short
    await fireEvent.input(passInput, { target: { value: 'short' } });
    await fireEvent.input(confirmInput, { target: { value: 'short' } });
    await fireEvent.click(submitBtn);

    expect(screen.getByRole('alert').textContent).toMatch(/at least 8 characters/i);
    expect(createSpy).not.toHaveBeenCalled();

    // Mismatched confirmation
    await fireEvent.input(passInput, { target: { value: 'quiet-ledger-pass' } });
    await fireEvent.input(confirmInput, { target: { value: 'different-passphrase' } });
    await fireEvent.click(submitBtn);

    expect(screen.getByRole('alert').textContent).toMatch(/do not match/i);
    expect(createSpy).not.toHaveBeenCalled();

    // Show / hide toggle
    const toggleBtn = screen.getByRole('button', { name: /show passphrase/i });
    await fireEvent.click(toggleBtn);
    expect(passInput.type).toBe('text');
    expect(confirmInput.type).toBe('text');
  });

  it('shows recovery key from rpc, supports copy, and gates Continue on the saved checkbox', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(App);

    await fireEvent.input(screen.getByLabelText(/^Passphrase/i), {
      target: { value: 'correct-horse-staple' },
    });
    await fireEvent.input(screen.getByLabelText(/^Confirm passphrase/i), {
      target: { value: 'correct-horse-staple' },
    });
    await fireEvent.click(screen.getByRole('button', { name: /create passphrase/i }));

    const keyBox = await screen.findByTestId('recovery-key');
    const groups = Array.from(keyBox.querySelectorAll('code')).map((el) => el.textContent);
    expect(groups.length).toBe(4);
    const fullKey = groups.join('-');
    expect(fullKey).toMatch(/^[A-Z]+-\d\d(-[A-Z]+-\d\d){3}$/);

    // Copy button uses navigator.clipboard, and falls back cleanly when clipboard rejects
    await fireEvent.click(screen.getByRole('button', { name: /copy recovery key/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(fullKey));

    writeText.mockRejectedValueOnce(new Error('Clipboard unavailable'));
    document.execCommand = vi.fn().mockReturnValue(true);
    await fireEvent.click(screen.getByRole('button', { name: /copied recovery key/i }));
    await waitFor(() => expect(document.execCommand).toHaveBeenCalledWith('copy'));

    // Continue is gated until checkbox is checked
    const continueBtn = screen.getByRole('button', { name: /^Continue$/i }) as HTMLButtonElement;
    expect(continueBtn.disabled).toBe(true);

    const savedCheckbox = screen.getByRole('checkbox', { name: /i saved it/i });
    await fireEvent.click(savedCheckbox);
    expect(continueBtn.disabled).toBe(false);

    await fireEvent.click(continueBtn);
    expect(await screen.findByRole('heading', { name: /import statements/i })).toBeTruthy();
  });

  it('skip-to-sample imports fixtures, shows import summary, and lands on #/home', async () => {
    const importSpy = vi.spyOn(rpc, 'importStatements');
    render(App);

    // Step 1
    await fireEvent.input(screen.getByLabelText(/^Passphrase/i), {
      target: { value: 'steady-harbor-key' },
    });
    await fireEvent.input(screen.getByLabelText(/^Confirm passphrase/i), {
      target: { value: 'steady-harbor-key' },
    });
    await fireEvent.click(screen.getByRole('button', { name: /create passphrase/i }));

    // Step 2
    await screen.findByTestId('recovery-key');
    await fireEvent.click(screen.getByRole('checkbox', { name: /i saved it/i }));
    await fireEvent.click(screen.getByRole('button', { name: /^Continue$/i }));

    // Step 3: Skip, use sample data
    const skipBtn = await screen.findByRole('button', { name: /skip, use sample data/i });
    await fireEvent.click(skipBtn);

    await waitFor(() => expect(importSpy).toHaveBeenCalledTimes(1));
    const sampleArg = importSpy.mock.calls[0][0];
    expect(sampleArg.length).toBeGreaterThan(0);

    // Import summary renders before landing on home
    const summary = await screen.findByRole('region', { name: /import summary/i });
    expect(summary.textContent).toMatch(/Sample statements loaded/i);
    expect(summary.textContent).toMatch(/Transactions/i);

    // Continue to #/home
    await fireEvent.click(screen.getByRole('button', { name: /continue to home/i }));
    expect(window.location.hash).toBe('#/home');
    expect(await screen.findByRole('heading', { level: 1, name: /^Home$/i })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: /primary/i })).toBeTruthy();
  });

  it('file input calls rpc.importStatements with File objects', async () => {
    const importSpy = vi.spyOn(rpc, 'importStatements');
    render(App, { props: { initialVaultCreated: true } });

    // Reachable any time via Nav Import action
    await fireEvent.click(screen.getByRole('link', { name: /^Import$/i }));
    expect(window.location.hash).toBe('#/import');

    const fileInput = screen.getByLabelText(/choose statement files/i) as HTMLInputElement;
    expect(fileInput.type).toBe('file');
    expect(fileInput.multiple).toBe(true);

    const f1 = new File(['date,amount\n2026-11-01,-1200'], 'checking-nov.csv', { type: 'text/csv' });
    const f2 = new File(['%PDF-1.4'], 'summit-nov.pdf', { type: 'application/pdf' });

    await fireEvent.change(fileInput, { target: { files: [f1, f2] } });

    await waitFor(() => expect(importSpy).toHaveBeenCalledTimes(1));
    const passedFiles = importSpy.mock.calls[0][0];
    expect(passedFiles).toHaveLength(2);
    expect(passedFiles[0]).toBeInstanceOf(File);
    expect(passedFiles[0].name).toBe('checking-nov.csv');
    expect(passedFiles[1]).toBeInstanceOf(File);
    expect(passedFiles[1].name).toBe('summit-nov.pdf');

    const summary = await screen.findByRole('region', { name: /import summary/i });
    expect(summary.textContent).toMatch(/Import complete/i);
  });
});

describe('Router and Nav', () => {
  it('switches tabs via Nav and hashchange, and mounts NumGallery at #/dev/num', async () => {
    render(App, { props: { initialVaultCreated: true } });

    expect(screen.getByRole('heading', { level: 1, name: /^Home$/i })).toBeTruthy();

    await fireEvent.click(screen.getByRole('link', { name: /^Spending$/i }));
    expect(window.location.hash).toBe('#/spending');
    expect(screen.getByRole('heading', { level: 1, name: /^Spending$/i })).toBeTruthy();

    await fireEvent.click(screen.getByRole('link', { name: /^Debts$/i }));
    expect(window.location.hash).toBe('#/debts');
    expect(screen.getByRole('heading', { level: 1, name: /^Debts$/i })).toBeTruthy();

    await fireEvent.click(screen.getByRole('link', { name: /^Goals$/i }));
    expect(window.location.hash).toBe('#/goals');
    expect(screen.getByRole('heading', { level: 1, name: /^Goals$/i })).toBeTruthy();

    // Direct hashchange to #/dev/num mounts the real NumGallery component
    window.location.hash = '#/dev/num';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(await screen.findByRole('heading', { name: /Show the math · Number Gallery/i })).toBeTruthy();
    expect(await screen.findByText(/Total to pay this month:/i)).toBeTruthy();
  });

  it('Nav marks only the active tab with aria-current="page"', async () => {
    const { rerender } = render(Nav, { props: { current: 'home' } });

    const homeLink = screen.getByRole('link', { name: /^Home$/i });
    const spendingLink = screen.getByRole('link', { name: /^Spending$/i });
    const debtsLink = screen.getByRole('link', { name: /^Debts$/i });
    const goalsLink = screen.getByRole('link', { name: /^Goals$/i });
    const importLink = screen.getByRole('link', { name: /^Import$/i });

    expect(homeLink.getAttribute('aria-current')).toBe('page');
    expect(spendingLink.getAttribute('aria-current')).toBeNull();
    expect(debtsLink.getAttribute('aria-current')).toBeNull();
    expect(goalsLink.getAttribute('aria-current')).toBeNull();
    expect(importLink.getAttribute('aria-current')).toBeNull();

    await rerender({ current: 'debts' });
    expect(homeLink.getAttribute('aria-current')).toBeNull();
    expect(debtsLink.getAttribute('aria-current')).toBe('page');

    await rerender({ current: 'import' });
    expect(debtsLink.getAttribute('aria-current')).toBeNull();
    expect(importLink.getAttribute('aria-current')).toBe('page');
  });
});
