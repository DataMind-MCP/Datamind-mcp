interface ConfigErrorScreenProps {
  readonly problems: readonly string[];
}

/** Shown instead of the app when the public build configuration is invalid. */
export function ConfigErrorScreen({ problems }: ConfigErrorScreenProps) {
  return (
    <main>
      <h1>DataMind cannot start</h1>
      <p>The client configuration is invalid. Fix these settings and rebuild:</p>
      <ul>
        {problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    </main>
  );
}
