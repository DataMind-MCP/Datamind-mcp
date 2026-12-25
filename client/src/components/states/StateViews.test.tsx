import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  DemoNotice,
  EmptyState,
  ErrorState,
  ForbiddenState,
  LoadingState,
  ModelUnavailableState,
} from './StateViews';

describe('state views', () => {
  it('loading and empty states are polite status messages', () => {
    render(
      <>
        <LoadingState label="Loading sessions" />
        <EmptyState title="No sessions yet" message="Ask a question to start." />
      </>,
    );
    const statuses = screen.getAllByRole('status');
    expect(statuses[0]).toHaveTextContent('Loading sessions');
    expect(statuses[1]).toHaveTextContent('No sessions yet');
    expect(statuses[1]).toHaveTextContent('Ask a question to start.');
  });

  it('error state is an alert with a reference id and only the given safe text', () => {
    render(<ErrorState message="The data service is unavailable." referenceId="5cfbd3f3-1842" />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('This could not be loaded');
    expect(alert).toHaveTextContent('The data service is unavailable.');
    expect(alert).toHaveTextContent('Reference: 5cfbd3f3-1842');
  });

  it('forbidden, model-unavailable and demo states say what they are', () => {
    render(
      <>
        <ForbiddenState />
        <ModelUnavailableState />
        <DemoNotice />
      </>,
    );
    expect(screen.getByText('Not available for your role')).toBeInTheDocument();
    expect(screen.getByText('No churn model is active')).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('Demo data');
  });
});
