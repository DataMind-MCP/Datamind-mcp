import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
} from 'react';
import { cn } from '../../lib/cn';
import { Icon } from './Icon';

/**
 * Labelled form controls. The label is always a real <label>; hint and error
 * are linked with aria-describedby; an error sets aria-invalid and is announced
 * (role="alert") when it appears. DESIGN.md: canvas fill, 0.25-0.5 rem radius,
 * focus moves the border to the accent blue. Control borders use line-strong
 * (>= 3:1) so the control is identifiable without the hairline colour.
 */
interface FieldChrome {
  readonly label: ReactNode;
  readonly hint?: ReactNode;
  readonly error?: string | undefined;
  /** Rendered at the end of the label row, e.g. a link. */
  readonly labelAside?: ReactNode;
}

export const controlClasses = cn(
  'w-full rounded-lg border border-line-strong bg-canvas px-3.5 text-body-md text-fg',
  'placeholder:text-fg-muted transition-colors duration-150',
  // No "outline-none on focus" here: in Tailwind 4 it sets --tw-outline-style to
  // none, which also removes the focus-visible outline below (found in P6-18).
  'focus:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus',
  'disabled:cursor-not-allowed disabled:opacity-60',
  'aria-[invalid=true]:border-danger',
);

function useFieldIds(id: string | undefined) {
  const generated = useId();
  const base = id ?? generated;
  return { inputId: base, hintId: `${base}-hint`, errorId: `${base}-error` };
}

function FieldFrame({
  inputId,
  hintId,
  errorId,
  label,
  hint,
  error,
  labelAside,
  children,
}: FieldChrome & { inputId: string; hintId: string; errorId: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="text-label-md text-fg-muted">
          {label}
        </label>
        {labelAside}
      </div>
      {children}
      {hint ? (
        <p id={hintId} className="text-body-sm text-fg-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="flex items-center gap-1.5 text-body-sm text-danger">
          <Icon name="error" size={14} />
          {error}
        </p>
      ) : null}
    </div>
  );
}

const describedBy = (hint: ReactNode, error: string | undefined, hintId: string, errorId: string) =>
  [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;

interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'>, FieldChrome {
  /** Rendered inside the control on the right, e.g. a visibility toggle. */
  readonly trailing?: ReactNode;
  readonly ref?: Ref<HTMLInputElement>;
}

export function TextField({
  label,
  hint,
  error,
  labelAside,
  trailing,
  id,
  className,
  ref,
  ...rest
}: InputProps) {
  const { inputId, hintId, errorId } = useFieldIds(id);
  return (
    <FieldFrame {...{ inputId, hintId, errorId, label, hint, error, labelAside }}>
      <div className="relative">
        <input
          ref={ref}
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(hint, error, hintId, errorId)}
          className={cn(controlClasses, 'h-10', trailing ? 'pr-10' : null, className)}
          {...rest}
        />
        {trailing ? (
          <div className="absolute inset-y-0 right-0 flex items-center pr-1">{trailing}</div>
        ) : null}
      </div>
    </FieldFrame>
  );
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement>, FieldChrome {
  readonly options: readonly {
    readonly value: string;
    readonly label: string;
    readonly disabled?: boolean;
  }[];
  readonly ref?: Ref<HTMLSelectElement>;
}

/** A native <select>: full keyboard and screen-reader support for free. */
export function SelectField({
  label,
  hint,
  error,
  labelAside,
  options,
  id,
  className,
  ref,
  ...rest
}: SelectProps) {
  const { inputId, hintId, errorId } = useFieldIds(id);
  return (
    <FieldFrame {...{ inputId, hintId, errorId, label, hint, error, labelAside }}>
      <div className="relative">
        <select
          ref={ref}
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(hint, error, hintId, errorId)}
          className={cn(controlClasses, 'h-10 appearance-none pr-9', className)}
          {...rest}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
        </select>
        <Icon
          name="chevronDown"
          size={16}
          className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-fg-muted"
        />
      </div>
    </FieldFrame>
  );
}
