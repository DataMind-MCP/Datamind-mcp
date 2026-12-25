import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTO_DISMISS_MS, ToastProvider, useToast, type ToastInput } from './Toast';

function Trigger({ toast }: { readonly toast: ToastInput }) {
  const { notify } = useToast();
  return (
    <button
      type="button"
      onClick={() => {
        notify(toast);
      }}
    >
      Notify
    </button>
  );
}

const renderWith = (toast: ToastInput) =>
  render(
    <ToastProvider>
      <Trigger toast={toast} />
    </ToastProvider>,
  );

describe('toasts', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('announces success politely and closes itself', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    renderWith({ title: 'User created', tone: 'success' });
    await user.click(screen.getByRole('button', { name: 'Notify' }));
    const region = screen.getByRole('status');
    expect(within(region).getByText('User created')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(AUTO_DISMISS_MS + 10);
    });
    expect(within(region).queryByText('User created')).not.toBeInTheDocument();
  });

  it('keeps errors (assertive) until dismissed and shows the reference id', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    renderWith({
      title: 'Could not save',
      tone: 'danger',
      message: 'Try again.',
      referenceId: 'trace-1',
    });
    await user.click(screen.getByRole('button', { name: 'Notify' }));
    const region = screen.getByRole('alert');
    expect(region).toHaveAttribute('aria-live', 'assertive');
    expect(region).toHaveTextContent('Reference: trace-1');
    act(() => {
      vi.advanceTimersByTime(AUTO_DISMISS_MS * 3);
    });
    expect(within(region).getByText('Could not save')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dismiss notification: Could not save' }));
    expect(within(region).queryByText('Could not save')).not.toBeInTheDocument();
  });

  it('shows at most four at a time', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    renderWith({ title: 'Warn', tone: 'warning' });
    for (let i = 0; i < 6; i += 1) await user.click(screen.getByRole('button', { name: 'Notify' }));
    expect(within(screen.getByRole('alert')).getAllByText('Warn')).toHaveLength(4);
  });

  it('refuses to work outside the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Trigger toast={{ title: 'x' }} />)).toThrow(
      'useToast must be used inside',
    );
  });
});
