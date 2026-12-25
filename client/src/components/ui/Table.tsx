import type { ReactNode, TdHTMLAttributes, ThHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

/**
 * Table primitives (DESIGN.md "Lists & Data Tables": single-line rows, hairline
 * dividers, navy hover, JetBrains Mono for numbers and ids). The wrapper scrolls
 * horizontally on narrow screens and is a focusable, labelled region so keyboard
 * users can scroll it (WCAG 2.1.1).
 */
interface TableProps {
  /** Visible or visually hidden caption; also labels the scroll region. */
  readonly caption: string;
  readonly captionHidden?: boolean;
  readonly children: ReactNode;
  readonly className?: string;
}

export function Table({ caption, captionHidden = false, children, className }: TableProps) {
  return (
    <div
      role="region"
      aria-label={caption}
      // A scrollable region must be reachable by keyboard.
      // eslint-disable-next-line jsx-a11y-x/no-noninteractive-tabindex -- scroll container (WCAG 2.1.1)
      tabIndex={0}
      className={cn('w-full overflow-x-auto rounded-lg border border-line', className)}
    >
      <table className="w-full border-collapse text-left text-body-md">
        <caption
          className={captionHidden ? 'sr-only' : 'px-4 py-3 text-left text-body-sm text-fg-muted'}
        >
          {caption}
        </caption>
        {children}
      </table>
    </div>
  );
}

export function THead({ children }: { readonly children: ReactNode }) {
  return <thead className="bg-nav text-label-md text-fg-muted">{children}</thead>;
}

export function TBody({ children }: { readonly children: ReactNode }) {
  return <tbody className="divide-y divide-line">{children}</tbody>;
}

export function Tr({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return <tr className={cn('transition-colors hover:bg-nav', className)}>{children}</tr>;
}

interface ThProps extends ThHTMLAttributes<HTMLTableCellElement> {
  readonly numeric?: boolean;
}

export function Th({ numeric = false, className, scope = 'col', children, ...rest }: ThProps) {
  return (
    <th
      scope={scope}
      className={cn(
        'px-4 py-2.5 font-medium whitespace-nowrap',
        numeric ? 'text-right' : null,
        className,
      )}
      {...rest}
    >
      {children}
    </th>
  );
}

interface TdProps extends TdHTMLAttributes<HTMLTableCellElement> {
  /** Right-aligned, tabular JetBrains Mono (numbers, ids, timestamps). */
  readonly numeric?: boolean;
  readonly mono?: boolean;
}

export function Td({ numeric = false, mono = false, className, children, ...rest }: TdProps) {
  return (
    <td
      className={cn(
        'px-4 py-2.5 align-middle text-fg',
        numeric ? 'text-right font-mono tabular' : null,
        mono && !numeric ? 'font-mono text-mono-code' : null,
        className,
      )}
      {...rest}
    >
      {children}
    </td>
  );
}
