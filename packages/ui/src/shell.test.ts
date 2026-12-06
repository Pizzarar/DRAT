import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.svelte';
import Nav from './lib/components/Nav.svelte';
import { navigate } from './lib/router';
import { rpc } from './lib/rpc/client';

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('First-run flow', () => {
  it('validates passphrase, sets aria-describedby + aria-invalid on both inputs (M1), and toggles visibility', async () => {
    const createSpy = vi.spyOn(rpc, 'createVault');
    render(App);

    const passInput = screen.getByLabelText(/^Passphrase/i) as HTMLInputElement;
    const confirmInput = screen.getByLabelText(/^Confirm passphrase/i) as HTMLInputElement;
    const submitBtn = screen.getByRole('button', { name: /create passphrase/i });

    expect(passInput.type).toBe('password');
    expect(confirmInput.type).toBe('password');
    expect(passInput.getAttribute('aria-describedby')).toBeNull();
    expect(confirmInput.getAttribute('aria-describedby')).toBeNull();
    expect(passInput.getAttribute('aria-invalid')).toBeNull();
    expect(confirmInput.getAttribute('aria-invalid')).toBeNull();

    // Too short -> sets error id, aria-describedby, and aria-invalid on both inputs
    await fireEvent.input(passInput, { target: { value: 'short' } });
    await fireEvent.input(confirmInput, { target: { value: 'short' } });
    await fireEvent.click(submitBtn);

    const shortAlert = screen.getByRole('alert');
    expect(shortAlert.textContent).toMatch(/at least 8 characters/i);
    expect(shortAlert.id).toBeTruthy();
    expect(passInput.getAttribute('aria-describedby')).toBe(shortAlert.id);
    expect(confirmInput.getAttribute('aria-describedby')).toBe(shortAlert.id);
    expect(passInput.getAttribute('aria-invalid')).toBe('true');
    expect(confirmInput.getAttribute('aria-invalid')).toBe('true');
    expect(createSpy).not.toHaveBeenCalled();

    // Editing clears aria-describedby and aria-invalid
    await fireEvent.input(passInput, { target: { value: 'quiet-ledger-pass' } });
    expect(passInput.getAttribute('aria-describedby')).toBeNull();
    expect(confirmInput.getAttribute('aria-describedby')).toBeNull();
    expect(passInput.getAttribute('aria-invalid')).toBeNull();
    expect(confirmInput.getAttribute('aria-invalid')).toBeNull();

    // Mismatched confirmation -> sets aria-describedby and aria-invalid on both inputs again
    await fireEvent.input(confirmInput, { target: { value: 'different-passphrase' } });
    await fireEvent.click(submitBtn);

    const mismatchAlert = screen.getByRole('alert');
    expect(mismatchAlert.textContent).toMatch(/do not match/i);
    expect(passInput.getAttribute('aria-describedby')).toBe(mismatchAlert.id);
    expect(confirmInput.getAttribute('aria-describedby')).toBe(mismatchAlert.id);
    expect(passInput.getAttribute('aria-invalid')).toBe('true');
    expect(confirmInput.getAttribute('aria-invalid')).toBe('true');
    expect(createSpy).not.toHaveBeenCalled();

    // Show / hide toggle
    const toggleBtn = screen.getByRole('button', { name: /show passphrase/i });
    await fireEvent.click(toggleBtn);
    expect(passInput.type).toBe('text');
    expect(confirmInput.type).toBe('text');
  });

  it('shows recovery key, supports copy + fallback, gates Continue, and focuses step headings on transitions (L1)', async () => {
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

    const step2Heading = await screen.findByRole('heading', { name: /save your recovery key/i });
    expect(step2Heading.getAttribute('tabindex')).toBe('-1');
    await waitFor(() => expect(document.activeElement).toBe(step2Heading));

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
    const step3Heading = await screen.findByRole('heading', { name: /import statements/i });
    expect(step3Heading.getAttribute('tabindex')).toBe('-1');
    await waitFor(() => expect(document.activeElement).toBe(step3Heading));
  });

  it('skip-to-sample announces summary in an always-mounted polite status region (M2) and lands on #/home', async () => {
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

    // Step 3: status container is already mounted before import runs
    const statusRegion = screen.getByRole('status');
    expect(statusRegion.getAttribute('aria-live')).toBe('polite');
    expect(statusRegion.textContent?.trim()).toBe('');

    const skipBtn = await screen.findByRole('button', { name: /skip, use sample data/i });
    await fireEvent.click(skipBtn);

    await waitFor(() => expect(importSpy).toHaveBeenCalledTimes(1));
    const sampleArg = importSpy.mock.calls[0][0];
    expect(sampleArg.length).toBeGreaterThan(0);

    // Import summary renders inside the same pre-mounted polite status container
    const summary = await screen.findByRole('region', { name: /import summary/i });
    expect(statusRegion.contains(summary)).toBe(true);
    expect(statusRegion.textContent).toMatch(/Sample statements loaded/i);
    expect(statusRegion.textContent).toMatch(/Transactions/i);

    // Continue to #/home
    await fireEvent.click(screen.getByRole('button', { name: /continue to home/i }));
    expect(window.location.hash).toBe('#/home');
    expect(await screen.findByRole('heading', { level: 1, name: /^Home$/i })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: /primary/i })).toBeTruthy();
  });

  it('file input calls rpc.importStatements with File objects and preserves focus while busy (L1, M2)', async () => {
    let resolveImport!: (value: Awaited<ReturnType<typeof rpc.importStatements>>) => void;
    const importSpy = vi.spyOn(rpc, 'importStatements').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveImport = resolve;
        }),
    );

    render(App, { props: { initialVaultCreated: true } });

    // Reachable any time via Nav Import action
    await fireEvent.click(screen.getByRole('link', { name: /^Import$/i }));
    expect(window.location.hash).toBe('#/import');

    const statusRegion = screen.getByRole('status');
    expect(statusRegion.getAttribute('aria-live')).toBe('polite');
    expect(statusRegion.textContent?.trim()).toBe('');

    const fileInput = screen.getByLabelText(/choose statement files/i) as HTMLInputElement;
    expect(fileInput.type).toBe('file');
    expect(fileInput.multiple).toBe(true);

    fileInput.focus();
    expect(document.activeElement).toBe(fileInput);

    const f1 = new File(['date,amount\n2026-11-01,-1200'], 'checking-nov.csv', { type: 'text/csv' });
    const f2 = new File(['%PDF-1.4'], 'summit-nov.pdf', { type: 'application/pdf' });

    await fireEvent.change(fileInput, { target: { files: [f1, f2] } });

    await waitFor(() => expect(importSpy).toHaveBeenCalledTimes(1));
    // While busy, focus stays on the file input and aria-disabled is set instead of HTML disabled
    expect(fileInput.getAttribute('aria-disabled')).toBe('true');
    expect(fileInput.disabled).toBe(false);
    expect(document.activeElement).toBe(fileInput);

    const passedFiles = importSpy.mock.calls[0][0];
    expect(passedFiles).toHaveLength(2);
    expect(passedFiles[0]).toBeInstanceOf(File);
    expect(passedFiles[0].name).toBe('checking-nov.csv');
    expect(passedFiles[1]).toBeInstanceOf(File);
    expect(passedFiles[1].name).toBe('summit-nov.pdf');

    resolveImport({ files: 2, accounts: 2, transactions: 46, newQueueCards: [] });

    const summary = await screen.findByRole('region', { name: /import summary/i });
    expect(statusRegion.contains(summary)).toBe(true);
    expect(summary.textContent).toMatch(/Import complete/i);
    expect(document.activeElement).toBe(fileInput);
  });
});

describe('Router and Nav', () => {
  it('switches tabs, avoids redundant synthetic hashchange, and rewrites unknown hashes to #/home via replaceState (L3)', async () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    window.location.hash = '#/unknown-tab';

    render(App, { props: { initialVaultCreated: true } });

    await waitFor(() => {
      expect(replaceSpy).toHaveBeenCalled();
      expect(window.location.hash).toBe('#/home');
    });
    expect(screen.getByRole('heading', { level: 1, name: /^Home$/i })).toBeTruthy();

    // navigate() to the already-active hash does not dispatch a synthetic hashchange
    const hashListener = vi.fn();
    window.addEventListener('hashchange', hashListener);
    navigate('home');
    expect(hashListener).not.toHaveBeenCalled();
    window.removeEventListener('hashchange', hashListener);

    await fireEvent.click(screen.getByRole('link', { name: /^Spending$/i }));
    expect(window.location.hash).toBe('#/spending');
    expect(screen.getByRole('heading', { level: 1, name: /^Spending$/i })).toBeTruthy();

    await fireEvent.click(screen.getByRole('link', { name: /^Debts$/i }));
    expect(window.location.hash).toBe('#/debts');
    expect(screen.getByRole('heading', { level: 1, name: /^Debts$/i })).toBeTruthy();

    await fireEvent.click(screen.getByRole('link', { name: /^Goals$/i }));
    expect(window.location.hash).toBe('#/goals');
    expect(screen.getByRole('heading', { level: 1, name: /^Goals$/i })).toBeTruthy();

    // Unknown hash navigated externally rewrites to #/home
    window.location.hash = '#/does-not-exist';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => {
      expect(window.location.hash).toBe('#/home');
      expect(screen.getByRole('heading', { level: 1, name: /^Home$/i })).toBeTruthy();
    });
  });

  it('gates #/dev/num behind first-run and import.meta.env.DEV (L4)', async () => {
    // 1) Unauthenticated visit to #/dev/num stays behind the first-run gate
    window.location.hash = '#/dev/num';
    const first = render(App);
    expect(screen.getByRole('heading', { name: /set up your local ledger/i })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /Show the math · Number Gallery/i })).toBeNull();
    first.unmount();

    // 2) Authenticated visit in DEV mounts NumGallery
    window.location.hash = '#/dev/num';
    const second = render(App, { props: { initialVaultCreated: true, devMode: true } });
    expect(await screen.findByRole('heading', { name: /Show the math · Number Gallery/i })).toBeTruthy();
    expect(await screen.findByText(/Total to pay this month:/i)).toBeTruthy();
    second.unmount();

    // 3) Authenticated visit when DEV is false rewrites #/dev/num to #/home
    window.location.hash = '#/dev/num';
    render(App, { props: { initialVaultCreated: true, devMode: false } });
    await waitFor(() => {
      expect(window.location.hash).toBe('#/home');
    });
    expect(screen.getByRole('heading', { level: 1, name: /^Home$/i })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /Show the math · Number Gallery/i })).toBeNull();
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
