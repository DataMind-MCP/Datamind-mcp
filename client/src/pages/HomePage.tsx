import { Card } from '../components/ui/Card';

/** Foundation landing page (P6-08). Replaced by the screen routes in P6-09. */
export function HomePage() {
  return (
    <>
      <title>Home · DataMind MCP</title>
      <h1 className="text-headline-md text-fg">DataMind MCP</h1>
      <Card className="mt-6" title="Frontend foundation">
        <p className="text-body-md text-fg-muted">
          The application shell is ready. The product screens arrive in Stage 4.
        </p>
      </Card>
    </>
  );
}
