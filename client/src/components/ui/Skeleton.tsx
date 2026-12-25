import { cn } from '../../lib/cn';

/** A placeholder block; decorative (hidden from assistive technology). */
export function Skeleton({ className }: { readonly className?: string }) {
  return (
    <div aria-hidden="true" className={cn('animate-pulse rounded bg-surface-raised', className)} />
  );
}

interface SkeletonGroupProps {
  /** Announced once by screen readers, e.g. "Loading customers". */
  readonly label: string;
  readonly lines?: number;
  readonly className?: string;
}

/** Several skeleton lines with one polite status message. */
export function SkeletonLines({ label, lines = 3, className }: SkeletonGroupProps) {
  return (
    <div role="status" aria-live="polite" className={cn('flex flex-col gap-2', className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cn('h-4', i === lines - 1 ? 'w-2/3' : 'w-full')} />
      ))}
    </div>
  );
}
