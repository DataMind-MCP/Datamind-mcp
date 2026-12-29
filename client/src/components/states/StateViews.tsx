import type { ReactNode } from 'react';
import { cn, table } from '../../lib/cn';
import { Icon, Spinner, type IconName } from '../ui/Icon';

/**
 * Shared state views for every data region (Requirement 8.2 uses all of them):
 * loading, empty, error (with a reference id, never raw server text),
 * forbidden, demo and model-unavailable. Copy is passed in by the caller; these
 * components never invent data.
 */
interface StateFrameProps {
  readonly icon: IconName | 'spinner';
  readonly title: string;
  readonly message?: ReactNode;
  readonly action?: ReactNode;
  readonly tone?: 'neutral' | 'danger' | 'warning' | 'ai';
  readonly role?: 'status' | 'alert';
  readonly compact?: boolean;
  readonly className?: string;
}

const TONE = table<NonNullable<StateFrameProps['tone']>, string>({
  neutral: 'text-fg-muted',
  danger: 'text-danger',
  warning: 'text-warning',
  ai: 'text-ai-text',
});

function StateFrame({
  icon,
  title,
  message,
  action,
  tone = 'neutral',
  role = 'status',
  compact = false,
  className,
}: StateFrameProps) {
  return (
    <div
      role={role}
      aria-live={role === 'status' ? 'polite' : undefined}
      className={cn(
        'flex flex-col items-center justify-center gap-2 text-center',
        compact ? 'py-6' : 'py-12',
        className,
      )}
    >
      <span className={TONE.get(tone)}>
        {icon === 'spinner' ? <Spinner size={20} /> : <Icon name={icon} size={22} />}
      </span>
      <p className="text-title-md text-fg">{title}</p>
      {message ? <div className="max-w-md text-body-sm text-fg-muted">{message}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function LoadingState({
  label = 'Loading',
  compact,
}: {
  readonly label?: string;
  readonly compact?: boolean;
}) {
  return <StateFrame icon="spinner" title={label} compact={compact} />;
}

export function EmptyState({
  title,
  message,
  action,
  compact,
}: {
  readonly title: string;
  readonly message?: ReactNode;
  readonly action?: ReactNode;
  readonly compact?: boolean;
}) {
  return (
    <StateFrame icon="inbox" title={title} message={message} action={action} compact={compact} />
  );
}

export function ErrorState({
  title = 'This could not be loaded',
  message,
  referenceId,
  action,
  compact,
}: {
  readonly title?: string;
  /** Safe, user-facing text (from the error code map), never a raw server message. */
  readonly message?: ReactNode;
  /** The envelope traceId, shown so support can find the request. */
  readonly referenceId?: string | undefined;
  readonly action?: ReactNode;
  readonly compact?: boolean;
}) {
  return (
    <StateFrame
      icon="error"
      tone="danger"
      role="alert"
      title={title}
      compact={compact}
      action={action}
      message={
        <>
          {message}
          {referenceId ? (
            <span className="mt-1 block font-mono text-mono-label text-fg-muted">
              Reference: {referenceId}
            </span>
          ) : null}
        </>
      }
    />
  );
}

export function ForbiddenState({ message }: { readonly message?: ReactNode }) {
  return (
    <StateFrame
      icon="lock"
      tone="warning"
      title="Not available for your role"
      message={message ?? 'Your account does not have access to this information.'}
    />
  );
}

export function ModelUnavailableState({ message }: { readonly message?: ReactNode }) {
  return (
    <StateFrame
      icon="sparkles"
      tone="ai"
      title="No churn model is active"
      message={message ?? 'Model-based results appear here once a verified model is loaded.'}
    />
  );
}

/** Persistent label for sample data (DEMO_FALLBACK_MODE): never hidden, never dismissible. */
export function DemoNotice({ className }: { readonly className?: string }) {
  return (
    <p
      role="note"
      className={cn(
        'flex items-center gap-2 rounded-md border border-warning bg-warning-surface px-3 py-2 text-body-sm text-warning',
        className,
      )}
    >
      <Icon name="info" size={16} />
      Demo data: these figures are sample fixtures, not your business data.
    </p>
  );
}
