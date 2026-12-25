import { Link, isRouteErrorResponse, useRouteError } from 'react-router';
import { buttonClasses } from './ui/Button';
import { ErrorFallback, errorDetail } from './ErrorFallback';

/** Error boundary for routes: render errors and failed lazy imports (e.g. after a deploy). */
export function RouteErrorPage() {
  const error = useRouteError();
  const home = (
    <Link className={buttonClasses('secondary')} to="/">
      Go to start page
    </Link>
  );
  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <ErrorFallback title="Page not found" message="This address does not match any page.">
        {home}
      </ErrorFallback>
    );
  }
  return (
    <ErrorFallback
      title="Something went wrong"
      message="This page could not be shown. Reloading usually fixes it, for example after an update."
      detail={errorDetail(error)}
    >
      {home}
    </ErrorFallback>
  );
}
