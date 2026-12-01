import * as RTooltip from '@radix-ui/react-tooltip';
import * as RSlider from '@radix-ui/react-slider';
import { Check, ChevronDown, X } from 'lucide-react';
import { forwardRef, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import './tokens.css';
import './primitives.css';

const cx = (...a: (string | false | undefined)[]) => a.filter(Boolean).join(' ');

/* ---------- Tooltip ---------- */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <RTooltip.Provider delayDuration={350} skipDelayDuration={150}>
      {children}
    </RTooltip.Provider>
  );
}

export function Tooltip({ content, kbd, children, side = 'bottom' }: { content: ReactNode; kbd?: string; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <RTooltip.Root>
      <RTooltip.Trigger asChild>{children}</RTooltip.Trigger>
      <RTooltip.Portal>
        <RTooltip.Content className="tooltip" side={side} sideOffset={6}>
          {content}
          {kbd && <Kbd>{kbd}</Kbd>}
        </RTooltip.Content>
      </RTooltip.Portal>
    </RTooltip.Root>
  );
}

/* ---------- Kbd ---------- */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

/* ---------- Button ---------- */
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'secondary' | 'primary' | 'ghost'; size?: 'sm' | 'md' };
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = 'secondary', size = 'md', className, ...rest }, ref) {
  return <button ref={ref} type="button" className={cx('btn', variant !== 'secondary' && `btn--${variant}`, size === 'sm' && 'btn--sm', className)} {...rest} />;
});

/* ---------- IconButton (always labelled + tooltip) ---------- */
type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  label: string;
  kbd?: string;
  icon: ReactNode;
  size?: 'sm' | 'md';
  tone?: 'plain' | 'solid' | 'bordered';
  /** Looks disabled and ignores clicks, but stays hoverable/focusable so the tooltip can say why. */
  lockedReason?: string;
};
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({ label, kbd, icon, size = 'md', tone = 'plain', lockedReason, className, onClick, ...rest }, ref) {
  return (
    <Tooltip content={lockedReason ?? label} kbd={lockedReason ? undefined : kbd}>
      <button ref={ref} type="button" aria-label={label} aria-disabled={lockedReason ? true : undefined} className={cx('iconbtn', size === 'sm' && 'iconbtn--sm', tone !== 'plain' && `iconbtn--${tone}`, lockedReason && 'iconbtn--locked', className)} onClick={lockedReason ? undefined : onClick} {...rest}>
        {icon}
      </button>
    </Tooltip>
  );
});

/* ---------- Panel ---------- */
export function Panel({ title, actions, footer, children, className }: { title?: ReactNode; actions?: ReactNode; footer?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('panel', className)}>
      {(title || actions) && (
        <header className="panel__head">
          {title && <h2 className="panel__title">{title}</h2>}
          {actions && <div className="panel__actions">{actions}</div>}
        </header>
      )}
      <div className="panel__body">{children}</div>
      {footer && <footer className="panel__foot">{footer}</footer>}
    </section>
  );
}

/* ---------- Slider ---------- */
export function Slider({ value, min, max, onChange, label, disabled }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string; disabled?: boolean }) {
  return (
    <RSlider.Root className="slider" value={[value]} min={min} max={Math.max(max, min)} step={1} disabled={disabled} onValueChange={([v]) => onChange(v)} aria-label={label}>
      <RSlider.Track className="slider__track">
        <RSlider.Range className="slider__range" />
      </RSlider.Track>
      <RSlider.Thumb className="slider__thumb" aria-label={label} />
    </RSlider.Root>
  );
}

/* ---------- Select (small custom menu) ---------- */
export interface SelectOption<T extends string> {
  value: T;
  label: string;
  hint?: string;
  /** Shows a green check next to the label (e.g. solved). */
  mark?: boolean;
}
export function Select<T extends string>({ value, options, onChange, size = 'md', align = 'left', up, label, prefix }: { value: T; options: SelectOption<T>[]; onChange: (v: T) => void; size?: 'sm' | 'md'; align?: 'left' | 'right'; up?: boolean; label: string; prefix?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
    };
  }, [open]);
  const current = options.find((o) => o.value === value);
  return (
    <div className={cx('select', size === 'sm' && 'select--sm')} ref={ref}>
      <button type="button" className="select__trigger" aria-haspopup="listbox" aria-expanded={open} aria-controls={id} aria-label={label} onClick={() => setOpen((o) => !o)}>
        {prefix}
        {current?.label ?? value}
        <ChevronDown />
      </button>
      {open && (
        <div id={id} role="listbox" className={cx('select__menu', up && 'select__menu--up', align === 'right' && 'select__menu--right')}>
          {options.map((o) => (
            <button
              key={o.value}
              role="option"
              aria-selected={o.value === value}
              className="select__item"
              onClick={() => {
                onChange(o.value);
                setOpen(false);
              }}
            >
              {o.label}
              {o.mark && <Check className="select__mark" aria-label="Solved" />}
              {o.hint && <span className="select__hint">{o.hint}</span>}
              {o.value === value && <Check />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- Modal / Drawer (overlay + Escape + focus on open) ---------- */
function useEscape(onClose: () => void) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
}

function Overlay({ side, title, onClose, children, width }: { side: 'center' | 'right'; title: string; onClose: () => void; children: ReactNode; width?: number }) {
  useEscape(onClose);
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => prev?.focus?.();
  }, []);
  return createPortal(
    <div className={cx('overlay', `overlay--${side}`)} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} className={cx('sheet', `sheet--${side}`)} style={width ? { width } : undefined}>
        <header className="sheet__head">
          <h2 id={titleId} className="sheet__title">{title}</h2>
          <IconButton size="sm" label="Close" icon={<X />} onClick={onClose} />
        </header>
        <div className="sheet__body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function Modal(props: { title: string; onClose: () => void; children: ReactNode; width?: number }) {
  return <Overlay side="center" {...props} />;
}
export function Drawer(props: { title: string; onClose: () => void; children: ReactNode; width?: number }) {
  return <Overlay side="right" {...props} />;
}
