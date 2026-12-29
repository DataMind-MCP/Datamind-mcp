import type { ReactNode } from 'react';
import { cn, table } from '../../lib/cn';

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'ai';

const TONES = table<BadgeTone, string>({
  neutral: 'bg-surface-raised text-fg-muted border-line',
  info: 'bg-info-surface text-info border-transparent',
  success: 'bg-success-surface text-success border-transparent',
  warning: 'bg-warning-surface text-warning border-transparent',
  danger: 'bg-danger-surface text-danger border-transparent',
  ai: 'bg-ai-surface text-ai-text border-transparent',
});

interface BadgeProps {
  readonly tone?: BadgeTone;
  /** JetBrains Mono label style (status and MCP tool badges, DESIGN.md "Chips & Badges"). */
  readonly mono?: boolean;
  readonly children: ReactNode;
  readonly className?: string;
}

/** Compact pill. Colour is never the only signal: the text says the state. */
export function Badge({ tone = 'neutral', mono = false, children, className }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 whitespace-nowrap',
        mono ? 'font-mono text-mono-label uppercase' : 'text-label-md',
        TONES.get(tone),
        className,
      )}
    >
      {children}
    </span>
  );
}
