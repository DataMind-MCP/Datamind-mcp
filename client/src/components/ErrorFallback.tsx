import { useId, type ReactNode } from 'react';
import { Button } from './ui/Button';
import { Icon } from './ui/Icon';

interface ErrorFallbackProps {
  readonly title: string;
  readonly message: string;
  /** Shown in development only; production never shows error internals. */
  readonly detail?: string | undefined;
  readonly children?: ReactNode;
}

/** Shared error panel for the route and app error boundaries. No router hooks inside. */
export function ErrorFallback({ title, message, detail, children }: ErrorFallbackProps) {
  const titleId = useId();
  return (
    <section
      role="alert"
      aria-labelledby={titleId}
      className="mx-auto mt-12 max-w-xl rounded-lg border border-line bg-surface p-6"
    >
      <div className="flex items-center gap-2 text-danger">
        <Icon name="error" />
        <h1 id={titleId} className="text-headline-sm text-fg">
          {title}
        </h1>
      </div>
      <p className="mt-2 text-body-md text-fg-muted">{message}</p>
      {import.meta.env.DEV && detail ? (
        <pre className="mt-4 overflow-auto rounded-md border border-line bg-canvas p-3 font-mono text-mono-code text-fg-muted">
          {detail}
        </pre>
      ) : null}
      <div className="mt-6 flex flex-wrap gap-3">
        <Button
          variant="primary"
          onClick={() => {
            window.location.reload();
          }}
        >
          Reload page
        </Button>
        {children}
      </div>
    </section>
  );
}

export function errorDetail(error: unknown): string | undefined {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return typeof error === 'string' ? error : undefined;
}
