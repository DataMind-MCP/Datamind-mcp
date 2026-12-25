import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppErrorBoundary } from './AppErrorBoundary';

describe('AppErrorBoundary', () => {
  it('renders children when nothing fails', () => {
    render(
      <AppErrorBoundary>
        <p>content</p>
      </AppErrorBoundary>,
    );
    expect(screen.getByText('content')).toBeInTheDocument();
  });

  it('replaces a crashed tree with a recovery panel', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Crash = () => {
      throw new Error('provider failed');
    };
    render(
      <AppErrorBoundary>
        <Crash />
      </AppErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');
    expect(screen.getByRole('link', { name: 'Go to start page' })).toHaveAttribute('href', '/');
  });
});
