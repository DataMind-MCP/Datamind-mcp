import { useId, type ReactNode } from 'react';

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
      className="mx-auto mt-12 max-w-xl rounded-lg border border-line bg-surface p-6 shadow-md"
    >
      <h1 id={titleId} className="text-xl font-semibold">
        {title}
      </h1>
      <p className="mt-2 text-fg-muted">{message}</p>
      {import.meta.env.DEV && detail ? (
        <pre className="mt-4 overflow-auto rounded-md bg-surface-muted p-3 font-mono text-xs">
          {detail}
        </pre>
      ) : null}
      <div className="mt-6 flex flex-wrap gap-3">
        <button
          type="button"
          className="rounded-md bg-primary px-4 py-2 font-medium text-on-primary hover:bg-primary-hover"
          onClick={() => {
            window.location.reload();
          }}
        >
          Reload page
        </button>
        {children}
      </div>
    </section>
  );
}

export function errorDetail(error: unknown): string | undefined {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return typeof error === 'string' ? error : undefined;
}
