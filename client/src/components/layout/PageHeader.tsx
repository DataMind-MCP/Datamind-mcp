import type { ReactNode } from 'react';

interface PageHeaderProps {
  readonly title: string;
  readonly description?: ReactNode;
  /** Small mono labels above the title (e.g. model version, data mode). */
  readonly eyebrow?: ReactNode;
  /** Buttons and links on the right. */
  readonly actions?: ReactNode;
}

/**
 * Page heading used by every screen (Stitch: headline, muted description,
 * actions on the right; stacked below 640 px). Also sets the document title.
 */
export function PageHeader({ title, description, eyebrow, actions }: PageHeaderProps) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <title>{`${title} · DataMind MCP`}</title>
      <div className="min-w-0">
        {eyebrow ? <div className="mb-2 flex flex-wrap items-center gap-2">{eyebrow}</div> : null}
        <h1 className="text-headline-md text-fg">{title}</h1>
        {description ? (
          <p className="mt-1 max-w-3xl text-body-md text-fg-muted">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
