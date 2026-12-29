interface ConfigErrorScreenProps {
  readonly problems: readonly string[];
}

/** Shown instead of the app when the public build configuration is invalid. */
export function ConfigErrorScreen({ problems }: ConfigErrorScreenProps) {
  return (
    <main className="mx-auto max-w-xl p-8">
      <h1 className="text-headline-md text-fg">DataMind MCP cannot start</h1>
      <p className="mt-2 text-body-md text-fg-muted">
        The client configuration is invalid. Fix these settings and rebuild:
      </p>
      <ul className="mt-4 list-disc pl-6 font-mono text-mono-code text-fg">
        {problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    </main>
  );
}
