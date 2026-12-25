import { isApiError } from '../../api/errors';
import { Button } from '../ui/Button';
import { ErrorState, ForbiddenState, ModelUnavailableState } from './StateViews';

/** Safe view data for a failed request: never the raw server message. */
export interface ErrorView {
  readonly kind: 'forbidden' | 'model_unavailable' | 'error';
  readonly message: string;
  readonly referenceId: string | undefined;
  readonly retryable: boolean;
}

export function errorView(error: unknown): ErrorView {
  if (!isApiError(error)) {
    return {
      kind: 'error',
      message: 'Something went wrong. Try again later.',
      referenceId: undefined,
      retryable: false,
    };
  }
  if (error.kind === 'http' && error.status === 403) {
    return {
      kind: 'forbidden',
      message: error.userMessage,
      referenceId: error.traceId,
      retryable: false,
    };
  }
  if (error.code === 'MODEL_UNAVAILABLE') {
    return {
      kind: 'model_unavailable',
      message: error.userMessage,
      referenceId: error.traceId,
      retryable: false,
    };
  }
  return {
    kind: 'error',
    message: error.userMessage,
    referenceId: error.traceId,
    // 429 can be retried by hand after the wait; it is never retried automatically.
    retryable: error.retryable || error.status === 429,
  };
}

/** The state view for a failed query: forbidden, model unavailable, or a safe error with a retry. */
export function ApiErrorState({
  error,
  onRetry,
  compact,
  title,
}: {
  readonly error: unknown;
  readonly onRetry?: () => void;
  readonly compact?: boolean;
  readonly title?: string;
}) {
  const view = errorView(error);
  if (view.kind === 'forbidden') return <ForbiddenState />;
  if (view.kind === 'model_unavailable') return <ModelUnavailableState />;
  return (
    <ErrorState
      compact={compact}
      {...(title ? { title } : {})}
      message={view.message}
      referenceId={view.referenceId}
      action={
        onRetry && view.retryable ? (
          <Button size="sm" onClick={onRetry}>
            Try again
          </Button>
        ) : undefined
      }
    />
  );
}
