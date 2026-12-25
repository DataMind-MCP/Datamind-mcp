import { Badge } from '../components/ui/Badge';
import { Card } from '../components/ui/Card';
import type { ScreenId } from '../app/navigation';
import { screenInfo } from '../app/screens';

/**
 * Route target for a screen that Stage 4 builds. It states what will appear
 * and where the data comes from; it shows no figures, sample or otherwise.
 */
export function ScreenPlaceholder({ screen }: { readonly screen: ScreenId }) {
  const info = screenInfo(screen);
  return (
    <>
      <title>{`${info.title} · DataMind MCP`}</title>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-headline-md text-fg">{info.title}</h1>
        <Badge mono>{info.task}</Badge>
      </div>
      <Card className="mt-6" title="Screen not built yet" level={2}>
        <p className="text-body-md text-fg-muted">
          This screen is built in Stage 4 ({info.task}) from the Stitch reference{' '}
          <code className="font-mono text-mono-code text-fg">{info.stitch}</code>. It will show only
          data from these Host endpoints:
        </p>
        <ul className="mt-3 flex flex-wrap gap-2">
          {info.sources.map((source) => (
            <li key={source}>
              <Badge tone="info" mono>
                {source}
              </Badge>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
