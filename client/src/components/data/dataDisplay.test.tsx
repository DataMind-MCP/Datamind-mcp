import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MetricCard } from './MetricCard';
import { ChurnRiskBadge, ChurnSourceBadge, SessionStatusBadge, ToolCallPill } from './StatusBadges';

describe('MetricCard', () => {
  it('shows a formatted mono value with its label and context', () => {
    render(<MetricCard label="Customers" value="2,000" detail="as of 23 Dec 2026" />);
    expect(screen.getByText('2,000')).toHaveClass('font-mono', 'tabular');
    expect(screen.getByText('as of 23 Dec 2026')).toBeInTheDocument();
  });

  it('shows the missing marker for a null value and a status while loading', () => {
    const { rerender } = render(<MetricCard label="Predicted churn" value={null} />);
    expect(screen.getByText('—')).toBeInTheDocument();
    rerender(<MetricCard label="Predicted churn" value="14.0%" loading detail="hidden" />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading Predicted churn');
    expect(screen.queryByText('14.0%')).not.toBeInTheDocument();
    expect(screen.queryByText('hidden')).not.toBeInTheDocument();
  });
});

describe('status badges', () => {
  it.each([
    ['running', 'Running'],
    ['completed', 'Completed'],
    ['failed', 'Failed'],
    ['aborted', 'Aborted'],
  ] as const)('session %s reads "%s"', (status, label) => {
    render(<SessionStatusBadge status={status} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('churn risk and source say what they are in text', () => {
    render(
      <>
        <ChurnRiskBadge risk="high" />
        <ChurnSourceBadge source="model" />
        <ChurnSourceBadge source="rule" />
      </>,
    );
    expect(screen.getByText('High risk')).toBeInTheDocument();
    expect(screen.getByText('Model')).toBeInTheDocument();
    expect(screen.getByText('Rule')).toBeInTheDocument();
  });

  it('tool-call pill shows tool, status in words and latency', () => {
    render(<ToolCallPill tool="get_customer_metrics" status="success" durationMs={63} />);
    expect(screen.getByText('get_customer_metrics')).toBeInTheDocument();
    expect(screen.getByText('success')).toBeInTheDocument();
    expect(screen.getByText('63 ms')).toBeInTheDocument();
  });
});
