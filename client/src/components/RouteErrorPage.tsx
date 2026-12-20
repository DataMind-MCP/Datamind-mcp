import { Link, isRouteErrorResponse, useRouteError } from 'react-router';
import { ErrorFallback, errorDetail } from './ErrorFallback';

/** Error boundary for routes: render errors and failed lazy imports (e.g. after a deploy). */
export function RouteErrorPage() {
  const error = useRouteError();

  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <ErrorFallback title="Page not found" message="This address does not match any page.">
        <Link className="rounded-md px-4 py-2 font-medium text-primary underline" to="/">
          Go to Ask
        </Link>
      </ErrorFallback>
    );
  }

  return (
    <ErrorFallback
      title="Something went wrong"
      message="This page could not be shown. Reloading usually fixes it, for example after an update."
      detail={errorDetail(error)}
    >
      <Link className="rounded-md px-4 py-2 font-medium text-primary underline" to="/">
        Go to Ask
      </Link>
    </ErrorFallback>
  );
}
