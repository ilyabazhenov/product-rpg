import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';

export interface MenuItem {
  id: string;
  label: string;
  icon?: IconName;
  /** Paints the icon: a project's color. */
  iconColor?: string;
  danger?: boolean;
  /** Muted text at the right edge: a count. */
  hint?: string;
  /** A picture before the text, in place of an icon. */
  lead?: ReactNode;
  /** A muted second line under the label: makes the row taller. */
  sub?: string;
  /** A thin line above this item. */
  divider?: boolean;
  /** The current choice: a check at the right edge. */
  checked?: boolean;
  /** A muted title above this item, with a line over it: starts a group («Источники»). */
  heading?: string;
  /** A status dot on the icon: works, connecting, needs you, does not work. */
  dot?: 'ok' | 'wait' | 'attn' | 'bad';
  /** Paints the hint: something needs the person, or is broken. */
  hintTone?: 'attn' | 'bad';
  onSelect: () => void;
}

interface MenuProps {
  /** Renders the trigger; receives open state and toggle. */
  trigger: (props: { open: boolean; toggle: () => void; id: string }) => ReactNode;
  items: MenuItem[];
  align?: 'start' | 'end';
  /** Opens above the trigger: for a trigger at the bottom of the window. */
  side?: 'bottom' | 'top';
  /** A muted line under the items: what the choice gives. */
  note?: string;
}

let counter = 0;

/** Small popover menu: closes on outside click, Esc, or selection; arrow keys move focus. */
export function Menu({ trigger, items, align = 'end', side = 'bottom', note }: MenuProps) {
  const [open, setOpen] = useState(false);
  const [id] = useState(() => `hx-menu-${++counter}`);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        // The focused item is about to go: the keyboard returns to where it opened the menu.
        root.current?.querySelector<HTMLButtonElement>('button')?.focus();
      }
    };
    // Another app or window took over: the menu goes, as in macOS.
    const onBlur = () => setOpen(false);
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);
    // The window's title strip drags the window and gives the page no clicks: while a menu is open
    // it takes clicks, so a click there closes the menu instead of being lost.
    document.body.classList.add('hx-menu-open');
    list.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onBlur);
      if (!document.querySelector('.hx-menu')) document.body.classList.remove('hx-menu-open');
    };
  }, [open]);

  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') setOpen(false);
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const buttons = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % buttons.length : (i - 1 + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  return (
    <div className="hx-menu-root" ref={root}>
      {trigger({ open, toggle: () => setOpen((o) => !o), id })}
      {open && (
        <div className={`hx-menu hx-menu--${align} ${side === 'top' ? 'hx-menu--up' : ''}`} role="menu" aria-label={items[0]?.heading} id={id} ref={list} onKeyDown={onListKey}>
          {items.map((it) => (
            <Fragment key={it.id}>
              {it.heading && (
                <div className="hx-menu-heading" role="presentation">
                  {it.heading}
                </div>
              )}
              <button
                type="button"
                role={it.checked === undefined ? 'menuitem' : 'menuitemradio'}
                aria-checked={it.checked}
                // A status row reads as «Express-чат: Ждёт разрешения», not two words run together.
                aria-label={it.sub ? [it.label, it.sub, it.hint].filter(Boolean).join('. ') : it.dot && it.hint ? `${it.label}: ${it.hint}` : undefined}
                className={`hx-menu-item ${it.sub ? 'is-tall' : ''} ${it.danger ? 'is-danger' : ''} ${it.divider && !it.heading ? 'has-divider' : ''}`}
                onClick={() => {
                  setOpen(false);
                  it.onSelect();
                }}
              >
                {it.lead}
                {it.icon &&
                  (it.dot ? (
                    <span className="hx-menu-ico">
                      <Icon name={it.icon} size={14} color={it.iconColor} />
                      <span className={`hx-menu-dot is-${it.dot}`} />
                    </span>
                  ) : (
                    <Icon name={it.icon} size={14} color={it.iconColor} />
                  ))}
                <span className="hx-menu-label">{it.label}{it.sub && <small>{it.sub}</small>}</span>
                {it.hint && <span className={`hx-menu-hint ${it.hintTone ? `is-${it.hintTone}` : ''}`}>{it.hint}</span>}
                {it.checked && <Icon name="check" size={14} className="hx-menu-check" />}
              </button>
            </Fragment>
          ))}
          {note && <p className="hx-menu-note">{note}</p>}
        </div>
      )}
    </div>
  );
}
