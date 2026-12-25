import { useId, type ReactNode } from 'react';
import { cn } from '../../lib/cn';

interface CardProps {
  /** Heading of the card; also names the region for assistive technology. */
  readonly title?: ReactNode;
  readonly description?: ReactNode;
  /** Controls on the right of the header (buttons, filters). */
  readonly actions?: ReactNode;
  /** Heading level inside the page (default 2). */
  readonly level?: 2 | 3;
  readonly padded?: boolean;
  readonly className?: string;
  readonly children?: ReactNode;
}

/** DESIGN.md card: #161B26 surface, 1px hairline, 0.5 rem radius, 1.5 rem padding. */
export function Card({
  title,
  description,
  actions,
  level = 2,
  padded = true,
  className,
  children,
}: CardProps) {
  const headingId = useId();
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <section
      aria-labelledby={title ? headingId : undefined}
      className={cn('rounded-lg border border-line bg-surface', padded ? 'p-6' : null, className)}
    >
      {title || actions ? (
        <div
          className={cn(
            'flex flex-wrap items-start justify-between gap-3',
            padded ? 'mb-4' : 'p-6 pb-4',
          )}
        >
          <div className="min-w-0">
            {title ? (
              <Heading id={headingId} className="text-headline-sm text-fg">
                {title}
              </Heading>
            ) : null}
            {description ? <p className="mt-1 text-body-sm text-fg-muted">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}
