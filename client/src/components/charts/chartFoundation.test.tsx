import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { describe, expect, it } from 'vitest';
import tokensCss from '../../styles/tokens.css?raw';
import { ChartFrame } from './ChartFrame';
import { ChartLegend, ChartTooltipContent } from './ChartTooltip';
import { CHART_COLORS, axisProps, seriesColor } from './chartTheme';

const TOKENS = new Map(
  [...tokensCss.matchAll(/--dm-color-([a-z0-9-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]),
);
const token = (name: string) => TOKENS.get(name);

describe('chart theme', () => {
  it('repeats the token colours exactly (SVG attributes cannot read CSS variables)', () => {
    expect(CHART_COLORS.series).toEqual([1, 2, 3, 4, 5].map((n) => token(`chart-${n}`)));
    expect(CHART_COLORS.grid).toBe(token('line'));
    expect(CHART_COLORS.axis).toBe(token('line-strong'));
    expect(CHART_COLORS.tick).toBe(token('fg-muted'));
    expect(CHART_COLORS.surface).toBe(token('surface'));
    expect(CHART_COLORS.risk).toEqual({
      low: token('chart-3'),
      medium: token('chart-4'),
      high: token('chart-5'),
    });
  });

  it('cycles the data palette', () => {
    expect(seriesColor(0)).toBe('#3b82f6');
    expect(seriesColor(5)).toBe('#3b82f6');
    expect(seriesColor(-1)).toBe('#f43f5e');
    expect(axisProps.tick.fill).toBe(CHART_COLORS.tick);
  });
});

// Deterministic test fixture (not production data).
const FIXTURE = [
  { label: 'A', value: 3 },
  { label: 'B', value: 7 },
];

function FixtureChart() {
  return (
    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 400, height: 200 }}>
      <BarChart data={FIXTURE}>
        <XAxis dataKey="label" {...axisProps} />
        <YAxis {...axisProps} />
        <Tooltip />
        <Bar dataKey="value" fill={seriesColor(0)} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

const fixtureTable = (
  <table>
    <caption>Fixture values</caption>
    <tbody>
      {FIXTURE.map((row) => (
        <tr key={row.label}>
          <th scope="row">{row.label}</th>
          <td>{row.value}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

describe('ChartFrame', () => {
  it('ready: hides the SVG from assistive technology, reads the summary and toggles the table', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ChartFrame
        title="Fixture"
        state={{ status: 'ready' }}
        summary="Two bars, highest B at 7."
        table={fixtureTable}
      >
        <FixtureChart />
      </ChartFrame>,
    );
    const region = screen.getByRole('region', { name: 'Fixture' });
    expect(within(region).getByText('Two bars, highest B at 7.')).toHaveClass('sr-only');
    expect(
      container.querySelector('svg.recharts-surface')?.closest('[aria-hidden="true"]'),
    ).not.toBeNull();
    const toggle = screen.getByRole('button', { name: 'Show data table' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('table', { name: 'Fixture values' })).not.toBeInTheDocument();
    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Hide data table' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('table', { name: 'Fixture values' })).toBeInTheDocument();
  });

  it('loading shows a skeleton and a status, not the chart', () => {
    const { container } = render(
      <ChartFrame title="Revenue" state={{ status: 'loading' }} summary="unused">
        <FixtureChart />
      </ChartFrame>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading Revenue');
    expect(container.querySelector('svg.recharts-surface')).toBeNull();
  });

  it('empty and error states replace the chart; the error shows safe text and a reference id', () => {
    render(
      <>
        <ChartFrame
          title="Empty"
          state={{ status: 'empty' }}
          summary="unused"
          table={fixtureTable}
        />
        <ChartFrame
          title="Broken"
          state={{
            status: 'error',
            message: 'The data service is unavailable.',
            referenceId: 'trace-9',
          }}
          summary="unused"
          table={fixtureTable}
        />
      </>,
    );
    expect(screen.getByText('No data for this period')).toBeInTheDocument();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('The data service is unavailable.');
    expect(alert).toHaveTextContent('Reference: trace-9');
    expect(screen.queryByRole('button', { name: 'Show data table' })).not.toBeInTheDocument();
  });
});

describe('tooltip and legend', () => {
  it('tooltip lists formatted rows; legend is a labelled list', () => {
    render(
      <>
        <ChartTooltipContent
          label="Dec 2026"
          rows={[{ name: 'Revenue', value: '$150,000.00', color: '#3b82f6' }]}
        />
        <ChartLegend items={[{ name: 'Revenue', color: '#3b82f6' }]} />
      </>,
    );
    expect(screen.getByText('Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('$150,000.00')).toHaveClass('tabular');
    expect(
      within(screen.getByRole('list', { name: 'Legend' })).getByText('Revenue'),
    ).toBeInTheDocument();
  });

  it('an empty tooltip renders nothing', () => {
    const { container } = render(<ChartTooltipContent rows={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
