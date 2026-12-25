import { cloneElement, useEffect, useId, useState, type ReactElement, type ReactNode } from 'react';
import { cn } from '../../lib/cn';

interface TriggerProps {
  'aria-describedby'?: string;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
}

interface TooltipProps {
  readonly content: ReactNode;
  /** One focusable element (button, link); the tooltip describes it. */
  readonly children: ReactElement<TriggerProps>;
  readonly side?: 'top' | 'bottom';
}

/**
 * Supplementary text on hover and keyboard focus (WCAG 1.4.13): linked with
 * aria-describedby, dismissible with Escape without moving focus, and it stays
 * while the pointer is over it. Never the only place essential information lives.
 */
export function Tooltip({ content, children, side = 'top' }: TooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const show = () => {
    setOpen(true);
  };
  const hide = () => {
    setOpen(false);
  };

  return (
    // The wrapper only keeps the tooltip open while the pointer moves onto it.
    // eslint-disable-next-line jsx-a11y-x/no-static-element-interactions -- hover persistence only; keyboard handled on the trigger
    <span className="relative inline-flex" onMouseLeave={hide}>
      {cloneElement(children, {
        'aria-describedby': open ? id : undefined,
        onMouseEnter: show,
        onFocus: show,
        onBlur: hide,
      })}
      <span
        id={id}
        role="tooltip"
        hidden={!open}
        className={cn(
          'absolute left-1/2 z-40 w-max max-w-64 -translate-x-1/2 rounded-md border border-line bg-surface-raised',
          'px-2.5 py-1.5 text-body-sm text-fg shadow-none',
          side === 'top' ? 'bottom-full mb-2' : 'top-full mt-2',
        )}
      >
        {content}
      </span>
    </span>
  );
}
