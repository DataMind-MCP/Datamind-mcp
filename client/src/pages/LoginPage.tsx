import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { isApiError } from '../api/errors';
import type { SessionEndReason } from '../api/session';
import { useSession, useSessionManager } from '../app/ServicesProvider';
import logoUrl from '../assets/datamind-logo.png';
import { Button } from '../components/ui/Button';
import { TextField } from '../components/ui/Field';
import { Icon } from '../components/ui/Icon';
import { table } from '../lib/cn';

/**
 * Sign-in screen (design-preference/login, OD-P6-12). Omitted from the Stitch
 * file because the product has no such feature: "Forgot password?", "Remember
 * this device" and the certification footer. The radial gradient is dropped;
 * the subtle grid stays.
 *
 * Calls the real `POST /api/v1/auth/login` through SessionManager. The password
 * is kept only in this form's state, cleared after every attempt, and never
 * logged. Errors are chosen from the status and code, never the server text.
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;

type Reason = Exclude<SessionEndReason, null>;
const REASON_TEXT = table<Reason, { readonly text: string; readonly tone: 'info' | 'warning' }>({
  signed_out: { text: 'You have signed out.', tone: 'info' },
  expired: { text: 'Your session has ended. Sign in again to continue.', tone: 'info' },
  reuse: {
    text: 'For your security, every session of this account was signed out. Sign in again.',
    tone: 'warning',
  },
  rate_limited: {
    text: 'Your session could not be renewed because of too many requests. Sign in again in a few minutes.',
    tone: 'warning',
  },
  unavailable: {
    text: 'DataMind MCP could not be reached to check your session. Sign in, or try again shortly.',
    tone: 'warning',
  },
});

function minutes(seconds: number | undefined): string {
  if (seconds === undefined) return 'a few minutes';
  const value = Math.max(1, Math.ceil(seconds / 60));
  return value === 1 ? '1 minute' : `${value} minutes`;
}

/** Safe text for a failed sign-in. */
export function loginErrorMessage(error: unknown): string {
  if (!isApiError(error)) return 'Sign-in failed. Try again.';
  if (error.kind === 'http' && error.status === 401) {
    // The Host answers wrong credentials and a deactivated account the same way.
    return 'The email or password is incorrect, or the account is deactivated.';
  }
  if (error.kind === 'http' && error.status === 429) {
    return `Too many sign-in attempts. Try again in ${minutes(error.retryAfterSeconds)}.`;
  }
  if (error.kind === 'http' && error.status === 400) {
    return 'Enter a valid email and a password of 8 to 128 characters.';
  }
  return error.userMessage;
}

interface FieldErrors {
  readonly email?: string;
  readonly password?: string;
}

function validate(email: string, password: string): FieldErrors {
  const errors: { email?: string; password?: string } = {};
  if (!EMAIL.test(email.trim())) errors.email = 'Enter your work email address.';
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    errors.password = `Enter your password (${PASSWORD_MIN} to ${PASSWORD_MAX} characters).`;
  }
  return errors;
}

export function LoginPage() {
  const session = useSessionManager();
  const { reason } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);

  const focusPasswordAfterSubmit = useRef(false);

  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );

  // The fields are disabled while submitting; move focus once they are enabled again.
  useEffect(() => {
    if (submitting || !focusPasswordAfterSubmit.current) return;
    focusPasswordAfterSubmit.current = false;
    passwordInput.current?.focus();
  }, [submitting]);

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const errors = validate(email, password);
    setFieldErrors(errors);
    setFormError(null);
    if (errors.email) {
      emailInput.current?.focus();
      return;
    }
    if (errors.password) {
      passwordInput.current?.focus();
      return;
    }
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setSubmitting(true);
    try {
      await session.login(email.trim(), password, current.signal);
      // PublicOnly sends the user on to the app once the session is set.
    } catch (error) {
      if (current.signal.aborted) return;
      setFormError(loginErrorMessage(error));
      setPassword('');
      focusPasswordAfterSubmit.current = true;
    } finally {
      if (!current.signal.aborted) setSubmitting(false);
    }
  };

  const notice = reason ? REASON_TEXT.get(reason) : undefined;

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-hidden bg-canvas">
      <title>Sign in · DataMind MCP</title>
      <div aria-hidden="true" className="architectural-grid pointer-events-none fixed inset-0" />
      <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-12 sm:px-6">
        <div className="w-full max-w-[420px]">
          <div className="mb-8 flex flex-col items-center text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-surface p-1.5">
              <img
                src={logoUrl}
                alt=""
                width={36}
                height={36}
                className="h-full w-full rounded-lg object-contain"
              />
            </div>
            <h1 className="text-headline-md text-fg">DataMind MCP</h1>
            <p className="mt-1.5 max-w-xs text-body-sm text-fg-muted">
              Intelligent Analytics. Connected Data. Better Decisions.
            </p>
          </div>

          <section
            aria-labelledby="login-heading"
            className="rounded-xl border border-line bg-surface p-6 sm:p-8"
          >
            <div className="mb-6">
              <h2 id="login-heading" className="text-headline-sm text-fg">
                Sign in to your workspace
              </h2>
              <p className="mt-1 text-body-sm text-fg-muted">
                Enter your enterprise credentials to continue.
              </p>
            </div>

            {notice && !formError ? (
              <p
                role="status"
                className={
                  notice.tone === 'warning'
                    ? 'mb-5 flex items-start gap-2 rounded-md border border-warning bg-warning-surface px-3 py-2 text-body-sm text-warning'
                    : 'mb-5 flex items-start gap-2 rounded-md border border-line bg-info-surface px-3 py-2 text-body-sm text-info'
                }
              >
                <Icon name="info" size={16} className="mt-0.5 shrink-0" />
                {notice.text}
              </p>
            ) : null}

            {formError ? (
              <p
                role="alert"
                className="mb-5 flex items-start gap-2 rounded-md border border-danger bg-danger-surface px-3 py-2 text-body-sm text-danger"
              >
                <Icon name="error" size={16} className="mt-0.5 shrink-0" />
                {formError}
              </p>
            ) : null}

            <form
              noValidate
              className="space-y-5"
              aria-label="Sign in"
              onSubmit={(event) => {
                void onSubmit(event);
              }}
            >
              <TextField
                ref={emailInput}
                label="Work email"
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                placeholder="name@company.com"
                required
                maxLength={254}
                value={email}
                error={fieldErrors.email}
                disabled={submitting}
                onChange={(event) => {
                  setEmail(event.target.value);
                }}
              />
              <TextField
                ref={passwordInput}
                label="Password"
                type={showPassword ? 'text' : 'password'}
                name="password"
                autoComplete="current-password"
                placeholder="••••••••••••"
                required
                maxLength={PASSWORD_MAX}
                value={password}
                error={fieldErrors.password}
                disabled={submitting}
                onChange={(event) => {
                  setPassword(event.target.value);
                }}
                trailing={
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    onClick={() => {
                      setShowPassword((value) => !value);
                    }}
                    className="rounded-md p-2 text-fg-muted transition-colors duration-150 hover:text-fg"
                  >
                    <Icon name={showPassword ? 'eyeOff' : 'eye'} size={18} />
                  </button>
                }
              />
              <Button type="submit" variant="primary" loading={submitting} className="mt-2 w-full">
                {submitting ? 'Authenticating…' : 'Sign in to Workspace'}
                {submitting ? null : <Icon name="arrowRight" size={18} />}
              </Button>
            </form>
          </section>
        </div>
      </main>
    </div>
  );
}
