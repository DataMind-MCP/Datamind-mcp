/** Route target for /login until the Login screen (P6-10) replaces it. */
export function LoginPlaceholder() {
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <title>Sign in · DataMind MCP</title>
      <div className="w-full max-w-[420px] rounded-xl border border-line bg-surface p-8">
        <h1 className="text-headline-sm text-fg">Sign in</h1>
        <p className="mt-1 text-body-sm text-fg-muted">The sign-in form is built in P6-10.</p>
      </div>
    </main>
  );
}
