import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <>
      <title>Page not found · DataMind</title>
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="mt-2 text-fg-muted">This address does not match any page.</p>
      <Link className="mt-4 inline-block font-medium text-primary underline" to="/">
        Go to Ask
      </Link>
    </>
  );
}
