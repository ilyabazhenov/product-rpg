import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  icon?: IconName;
  iconRight?: IconName;
  /** Required for icon-only buttons: becomes the accessible name and the tooltip. */
  label?: string;
  /** Tooltip text for buttons that have a visible label too (e.g. a shortcut hint). */
  tip?: string;
  tipAlign?: 'start' | 'end';
  tipSide?: 'top';
  children?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, iconRight, label, tip, tipAlign, tipSide, className, children, type = 'button', ...rest },
  ref,
) {
  const iconOnly = !children && !!icon;
  const iconSize = size === 'lg' ? 18 : size === 'sm' ? 14 : 16;
  // tip="" opts out when a wrapper shows the tooltip instead (e.g. around a disabled button).
  const tooltip = (tip ?? (iconOnly ? label : undefined)) || undefined;
  const cls = ['hx-btn', `hx-btn--${variant}`, `hx-btn--${size}`, iconOnly && 'hx-btn--icon', className].filter(Boolean).join(' ');
  return (
    <button
      ref={ref}
      type={type}
      className={cls}
      aria-label={iconOnly ? label : rest['aria-label']}
      aria-description={iconOnly ? undefined : tooltip}
      data-tip={tooltip}
      data-tip-align={tooltip ? tipAlign : undefined}
      data-tip-side={tooltip ? tipSide : undefined}
      {...rest}
    >
      {icon && <Icon name={icon} size={iconSize} />}
      {children && <span className="hx-btn-label">{children}</span>}
      {iconRight && <Icon name={iconRight} size={iconSize} />}
    </button>
  );
});
