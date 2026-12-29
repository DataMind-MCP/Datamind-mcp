import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { cn, table } from '../../lib/cn';
import { Spinner } from './Icon';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  /** Shows a spinner, sets aria-busy and blocks clicks; the label stays readable. */
  readonly loading?: boolean;
  readonly icon?: ReactNode;
  readonly ref?: Ref<HTMLButtonElement>;
}

const VARIANTS = table<ButtonVariant, string>({
  // DESIGN.md: solid blue primary, card-surface secondary, transparent ghost.
  primary: 'bg-primary-solid text-on-primary hover:bg-primary-solid-hover border-transparent',
  secondary: 'bg-surface text-fg border-line-strong hover:bg-surface-raised',
  ghost: 'bg-transparent text-fg-muted border-transparent hover:text-fg hover:bg-surface-raised',
  danger: 'bg-danger-surface text-danger border-danger hover:bg-surface-raised',
});

const SIZES = table<ButtonSize, string>({
  sm: 'h-8 px-3 text-label-md gap-1.5',
  md: 'h-10 px-4 text-label-md gap-2',
});

export const buttonClasses = (variant: ButtonVariant = 'secondary', size: ButtonSize = 'md') =>
  cn(
    'inline-flex items-center justify-center rounded-lg border font-medium whitespace-nowrap',
    'transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60',
    VARIANTS.get(variant),
    SIZES.get(size),
  );

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon,
  disabled,
  className,
  children,
  type = 'button',
  ref,
  ...rest
}: ButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled === true || loading}
      aria-busy={loading || undefined}
      className={cn(buttonClasses(variant, size), className)}
      {...rest}
    >
      {loading ? <Spinner /> : icon}
      {children}
    </button>
  );
}
