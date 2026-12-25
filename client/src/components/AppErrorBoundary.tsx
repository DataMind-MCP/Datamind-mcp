import { Component, type ErrorInfo, type ReactNode } from 'react';
import { logger } from '../lib/logger';
import { buttonClasses } from './ui/Button';
import { ErrorFallback, errorDetail } from './ErrorFallback';

interface Props {
  readonly children: ReactNode;
}

interface State {
  readonly error: unknown;
  readonly failed: boolean;
}

/**
 * Last line of defence for render errors outside the router (providers, the
 * router itself). Route errors are handled by RouteErrorPage inside the shell.
 */
export class AppErrorBoundary extends Component<Props, State> {
  override state: State = { error: undefined, failed: false };

  static getDerivedStateFromError(error: unknown): State {
    return { error, failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    logger.error('render error outside the router', { error, componentStack: info.componentStack });
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="px-4">
        <ErrorFallback
          title="Something went wrong"
          message="DataMind MCP hit an unexpected error. Reload the page to continue."
          detail={errorDetail(this.state.error)}
        >
          <a className={buttonClasses('secondary')} href="/">
            Go to start page
          </a>
        </ErrorFallback>
      </main>
    );
  }
}
