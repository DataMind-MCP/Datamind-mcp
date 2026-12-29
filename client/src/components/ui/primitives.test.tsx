import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Badge } from './Badge';
import { Button } from './Button';
import { Card } from './Card';
import { Dialog } from './Dialog';
import { SelectField, TextField } from './Field';
import { Skeleton, SkeletonLines } from './Skeleton';
import { TBody, THead, Table, Td, Th, Tr } from './Table';
import { Tooltip } from './Tooltip';

describe('Button', () => {
  it('is a real button with a safe default type and a visible label', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveAttribute('type', 'button');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('loading blocks clicks, sets aria-busy and keeps the label', async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Signing in
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Signing in' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('is reachable with the keyboard and activates with Enter and Space', async () => {
    const onClick = vi.fn();
    const user = userEvent.setup();
    render(<Button onClick={onClick}>Go</Button>);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Go' })).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onClick).toHaveBeenCalledTimes(2);
  });
});

describe('TextField and SelectField', () => {
  it('labels the control and links hint and error', () => {
    render(
      <TextField label="Work email" hint="Your company address" error="Enter a valid email" />,
    );
    const input = screen.getByLabelText('Work email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Your company address Enter a valid email');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email');
  });

  it('has no aria-invalid or description without hint and error', () => {
    render(<TextField label="Name" />);
    const input = screen.getByLabelText('Name');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).not.toHaveAttribute('aria-describedby');
  });

  it('SelectField is a native labelled select', async () => {
    const user = userEvent.setup();
    render(
      <SelectField
        label="Role"
        defaultValue="VIEWER"
        options={[
          { value: 'VIEWER', label: 'Viewer' },
          { value: 'ADMIN', label: 'Admin' },
        ]}
      />,
    );
    const select = screen.getByRole('combobox', { name: 'Role' });
    await user.selectOptions(select, 'ADMIN');
    expect(select).toHaveValue('ADMIN');
  });
});

describe('Badge, Card, Skeleton', () => {
  it('Badge carries its state in text', () => {
    render(<Badge tone="success">Completed</Badge>);
    expect(screen.getByText('Completed')).toBeInTheDocument();
  });

  it('Card is a region named by its heading', () => {
    render(
      <Card title="Churn risk" description="By plan tier">
        body
      </Card>,
    );
    const region = screen.getByRole('region', { name: 'Churn risk' });
    expect(
      within(region).getByRole('heading', { level: 2, name: 'Churn risk' }),
    ).toBeInTheDocument();
  });

  it('Skeleton blocks are hidden; the group announces one status', () => {
    const { container } = render(
      <>
        <Skeleton className="h-4" />
        <SkeletonLines label="Loading customers" lines={4} />
      </>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading customers');
    expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(5);
  });
});

describe('Table primitives', () => {
  it('renders a captioned table in a keyboard-scrollable region with header scopes', () => {
    render(
      <Table caption="Customers">
        <THead>
          <tr>
            <Th>Customer</Th>
            <Th numeric>Spend</Th>
          </tr>
        </THead>
        <TBody>
          <Tr>
            <Td mono>CUST-0001</Td>
            <Td numeric>49.00</Td>
          </Tr>
        </TBody>
      </Table>,
    );
    const region = screen.getByRole('region', { name: 'Customers' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('table', { name: 'Customers' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Spend' })).toHaveAttribute('scope', 'col');
    expect(screen.getByRole('cell', { name: '49.00' })).toHaveClass('tabular');
  });
});

describe('Tooltip', () => {
  it('shows on focus, describes the trigger and hides with Escape (WCAG 1.4.13)', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip content="Masked for privacy">
        <button type="button">Email</button>
      </Tooltip>,
    );
    const trigger = screen.getByRole('button', { name: 'Email' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    await user.tab();
    expect(trigger).toHaveFocus();
    expect(screen.getByRole('tooltip')).toHaveTextContent('Masked for privacy');
    expect(trigger).toHaveAccessibleDescription('Masked for privacy');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('shows on hover', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip content="Help">
        <button type="button">?</button>
      </Tooltip>,
    );
    await user.hover(screen.getByRole('button', { name: '?' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Help');
  });
});

function DialogHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        Open
      </button>
      <Dialog
        open={open}
        title="Deactivate user"
        description="The user is signed out on their next request."
        onClose={() => {
          setOpen(false);
        }}
        actions={
          <>
            <button type="button">Cancel</button>
            <button type="button">Confirm</button>
          </>
        }
      />
    </>
  );
}

describe('Dialog', () => {
  it('is a labelled modal that traps focus, closes with Escape and restores focus', async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await user.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Deactivate user' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription('The user is signed out on their next request.');
    const close = within(dialog).getByRole('button', { name: 'Close dialog' });
    expect(close).toHaveFocus();
    await user.tab();
    await user.tab();
    expect(within(dialog).getByRole('button', { name: 'Confirm' })).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(within(dialog).getByRole('button', { name: 'Confirm' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('closes from its close button', async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
