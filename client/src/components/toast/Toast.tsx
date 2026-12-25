import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { cn } from '../../lib/cn';
import { Icon, type IconName } from '../ui/Icon';

export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface ToastInput {
  readonly title: string;
  readonly message?: string;
  readonly tone?: ToastTone;
  /** Shown in mono under the message, e.g. the envelope traceId. */
  readonly referenceId?: string;
}

interface ToastItem extends Required<Pick<ToastInput, 'title' | 'tone'>> {
  readonly id: number;
  readonly message: string | undefined;
  readonly referenceId: string | undefined;
}

interface ToastApi {
  readonly notify: (toast: ToastInput) => void;
  readonly dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/** Information and success toasts close themselves; warnings and errors stay until dismissed. */
export const AUTO_DISMISS_MS = 6_000;
const MAX_VISIBLE = 4;

const TONE: Record<ToastTone, { readonly icon: IconName; readonly classes: string }> = {
  info: { icon: 'info', classes: 'border-line text-info' },
  success: { icon: 'check', classes: 'border-line text-success' },
  warning: { icon: 'alert', classes: 'border-warning text-warning' },
  danger: { icon: 'error', classes: 'border-danger text-danger' },
};

/**
 * One notification region for the app. Two live regions: polite for info and
 * success, assertive for warnings and errors. Nothing here logs or stores the
 * text, so callers must not pass secrets or raw server errors (they do not).
 */
export function ToastProvider({ children }: { readonly children: ReactNode }) {
  const [toasts, setToasts] = useState<readonly ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
    setToasts((list) => list.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback(
    (input: ToastInput) => {
      const id = nextId.current++;
      const tone = input.tone ?? 'info';
      setToasts((list) =>
        [
          ...list,
          { id, tone, title: input.title, message: input.message, referenceId: input.referenceId },
        ].slice(-MAX_VISIBLE),
      );
      if (tone === 'info' || tone === 'success') {
        timers.current.set(
          id,
          setTimeout(() => {
            dismiss(id);
          }, AUTO_DISMISS_MS),
        );
      }
    },
    [dismiss],
  );

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
    };
  }, []);

  const api = useMemo(() => ({ notify, dismiss }), [notify, dismiss]);
  const polite = toasts.filter((t) => t.tone === 'info' || t.tone === 'success');
  const assertive = toasts.filter((t) => t.tone === 'warning' || t.tone === 'danger');

  return (
    <ToastContext value={api}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2">
        <div role="status" aria-live="polite" className="flex flex-col gap-2">
          {polite.map((toast) => (
            <ToastCard key={toast.id} toast={toast} onDismiss={dismiss} />
          ))}
        </div>
        <div role="alert" aria-live="assertive" className="flex flex-col gap-2">
          {assertive.map((toast) => (
            <ToastCard key={toast.id} toast={toast} onDismiss={dismiss} />
          ))}
        </div>
      </div>
    </ToastContext>
  );
}

function ToastCard({
  toast,
  onDismiss,
}: {
  readonly toast: ToastItem;
  readonly onDismiss: (id: number) => void;
}) {
  const tone = TONE[toast.tone];
  return (
    <div
      className={cn(
        'pointer-events-auto flex items-start gap-3 rounded-lg border bg-surface-raised p-3',
        tone.classes,
      )}
    >
      <Icon name={tone.icon} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-title-md text-fg">{toast.title}</p>
        {toast.message ? (
          <p className="mt-0.5 text-body-sm text-fg-muted">{toast.message}</p>
        ) : null}
        {toast.referenceId ? (
          <p className="mt-1 font-mono text-mono-label text-fg-muted">
            Reference: {toast.referenceId}
          </p>
        ) : null}
      </div>
      <button
        type="button"
        aria-label={`Dismiss notification: ${toast.title}`}
        onClick={() => {
          onDismiss(toast.id);
        }}
        className="rounded p-0.5 text-fg-muted hover:bg-surface hover:text-fg"
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

export function useToast(): ToastApi {
  const api = use(ToastContext);
  if (!api) throw new Error('useToast must be used inside <ToastProvider>');
  return api;
}
