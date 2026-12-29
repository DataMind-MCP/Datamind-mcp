import { Link } from 'react-router';
import { buttonClasses } from '../components/ui/Button';

export function NotFoundPage() {
  return (
    <>
      <title>Page not found · DataMind MCP</title>
      <h1 className="text-headline-md text-fg">Page not found</h1>
      <p className="mt-2 text-body-md text-fg-muted">This address does not match any page.</p>
      <Link className={`${buttonClasses('secondary')} mt-6`} to="/">
        Go to start page
      </Link>
    </>
  );
}
